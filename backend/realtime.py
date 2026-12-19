"""Exactly one upstream stream; downstream selections and sequence numbers are private."""

import asyncio
from collections import OrderedDict
import json
import random
import time
import uuid
from .market import (
    NY, calc, clock, iex_venue, instant, iso, number, session, observation_fault,
)
from .providers import Upstream, stream_error, failure
from websockets.exceptions import WebSocketException, InvalidStatus

from .trade_integrity import (
    TradeIntegrity,
    quote_ref,
    ref,
    public_quote,
    Rejected,
    update_fault,
    valid_trade_id,
)


# At most one pending local projection per symbol, irrespective of the number
# of trades or open browsers. No supplier REST call or periodic polling.
SESSION_PUSH_SECONDS = 1.0


class Peer:
    def __init__(self):
        self.symbols = []
        self.queue = asyncio.Queue(maxsize=64)
        self.overflow = False
        self.epoch = uuid.uuid4().hex
        self.seq = 0
        self.request_id = None

    def emit(self, msg):
        if self.overflow:
            return
        if self.queue.full():
            # Don't silently drop controls. Require reconnect + REST snapshot instead.
            self.overflow = True
            while not self.queue.empty():
                self.queue.get_nowait()
            msg = {"type": "reset", "reason": "slow_client"}
        self.seq += 1
        self.queue.put_nowait(dict(msg, epoch=self.epoch, seq=self.seq))


class Hub:
    def __init__(self, provider, db, limit):
        self.p = provider
        self.db = db
        self.limit = limit
        self.peers = []
        self.changed = asyncio.Event()
        self.confirmed = set()
        self.task = None
        self.state = "idle"
        self.reason = None
        self.quotes = OrderedDict()
        self.dirty = {}
        self.last_sync = None
        self.rest_lock = asyncio.Lock()
        self.checked = {}
        self.legacy_checked = OrderedDict()
        self.last_flush = 0
        self.history = None
        self.session_quotes = None
        self.session_pushes = {}
        self.reconnect_after = 0.0
        self.integrity = TradeIntegrity(db)
        self.refresh_needed = set()
        self.refresh_task = None
        self.next_integrity_refresh = 0.0

    def add(self):
        if len(self.peers) >= 12:
            raise Upstream("client_limit", 429)
        p = Peer()
        self.peers.append(p)
        p.emit({"type": "status", "stream": self.state, "reason": self.reason})
        return p

    def remove(self, p):
        if p in self.peers:
            self.peers.remove(p)
        self.changed.set()

    def desired(self):
        return list(dict.fromkeys(s for p in self.peers for s in p.symbols))[
            : self.limit
        ]

    def ack(self, p):
        allowed = set(self.desired())
        p.emit(
            {
                "type": "ack",
                "requestId": p.request_id,
                "active": [
                    s for s in p.symbols if s in self.confirmed and s in allowed
                ],
                "pending": [
                    s for s in p.symbols if s in allowed and s not in self.confirmed
                ],
                "snapshotOnly": [s for s in p.symbols if s not in allowed],
                "reason": "symbol_limit"
                if any(s not in allowed for s in p.symbols)
                else self.reason,
            }
        )

    def select(self, p, kind, requested, request_id):
        p.request_id = request_id
        new = (
            list(dict.fromkeys(p.symbols + requested))
            if kind == "subscribe"
            else [s for s in p.symbols if s not in requested]
        )
        if len(new) > 100:
            raise ValueError("symbol_limit")
        p.symbols = new
        self.ack(p)
        self.changed.set()
        if self.desired() and (not self.task or self.task.done()):
            self.task = asyncio.create_task(self.run())
        if self.history:
            self.history.wake()

    def get(self, s):
        revision, reason = self.integrity.state(s)
        if reason:
            return None
        now = clock()
        q = self.quotes.get(s)
        observed = instant(q.get("eventTime")) if q else None
        if (
            not iex_venue(q)
            or observation_fault(observed, now)
            or self.integrity.invalid(quote_ref(q))
        ):
            q = self.db.quote(s)
            observed = instant(q.get("eventTime")) if q else None
        if (
            not iex_venue(q)
            or observation_fault(observed, now)
            or self.integrity.invalid(quote_ref(q))
            or (revision and quote_ref(q) is None)
        ):
            return None
        age = (now - observed).total_seconds()
        current = session(now, self.p.cal)
        if (
            current == "unknown"
            and getattr(self.p, "cal_span", None) == now.astimezone(NY).date()
        ):
            current = "closed"
        revision_info = (
            {"quoteRevision": revision, "quoteIntegrity": "verified"}
            if revision
            else {}
        )
        return dict(
            q,
            **revision_info,
            eventAgeSeconds=max(0, age),
            marketNow=current,
            streamState=self.state,
            isStale=age < 0 or (current != "closed" and age > 120),
            **self.db.identity(s),
        )

    def quarantine_legacy_pair(self, s):
        if not self.session_quotes or s in self.legacy_checked:
            return
        # Only consider a loaded legacy row, never a newer buffered trade.
        if s in self.quotes:
            return
        q = self.get(s)
        if q is None:
            # A moved wall clock or a temporary hold can make a persisted
            # record unreadable now. Recheck it before it can later be shown.
            return
        key = quote_ref(q)
        if (
            key
            and q.get("tradeUpdate") == "corrected"
            and q.get("currency") == "USD"
            and q.get("isMock") is False
            and self.session_quotes.conflicting_cached_correction(q, key)
        ):
            # The correction and its cached phase contradict each other.
            # With no durable original source clock, never choose either price.
            # Keep both original rows in storage until a verified replacement
            # arrives. This only blocks their display and replay, and does not
            # infer any problem with a separately sourced historical candle.
            self.integrity.mark(
                s, key, "trade_corrected_pending", True, preserve_quote=True
            )
        self.legacy_checked[s] = None
        if len(self.legacy_checked) > 512:
            self.legacy_checked.popitem(last=False)

    def session_control(self, s):
        revision, _ = self.integrity.state(s)
        return dict(
            symbol=s, quoteRevision=revision, **self.session_quotes.display(s, clock())
        )

    def clear_session_pushes(self):
        for pending in self.session_pushes.values():
            pending.cancel()
        self.session_pushes.clear()

    def schedule_session_push(self, s):
        if s not in self.session_pushes:
            self.session_pushes[s] = asyncio.get_running_loop().call_later(
                SESSION_PUSH_SECONDS, self.push_session, s
            )

    def push_session(self, s):
        self.session_pushes.pop(s, None)
        if self.state != "live" or s not in self.confirmed or s not in self.desired():
            return
        item = self.session_control(s)
        for p in self.peers:
            if s in p.symbols:
                p.emit({"type": "snapshot", "items": [item]})

    def save(self, q, *, stream=False, push_session=False):
        s = q["symbol"]
        old = self.get(s)
        if not iex_venue(q):
            return old
        trade_ref = quote_ref(q)
        revision, blocked = self.integrity.state(s)
        if observation_fault(
            instant(q.get("eventTime")), clock()
        ) or self.integrity.invalid(trade_ref):
            return old
        if revision and not trade_ref:
            return old
        observed = instant(q["eventTime"])
        if trade_ref and (
            (
                quote_ref(old) == trade_ref
                and instant(old["eventTime"]) == observed
                and q["price"] != old["price"]
                and "corrected" in (q.get("tradeUpdate"), old.get("tradeUpdate"))
            )
            or (
                q.get("tradeUpdate") == "corrected"
                and self.session_quotes
                and self.session_quotes.conflicting_legacy_clock(q, trade_ref)
            )
        ):
            # v3 did not retain the source sub-microsecond clock. Keep this
            # identity withdrawn rather than asserting the equal clock is exact.
            self.reject_trade(
                s, Rejected(trade_ref, observed, "trade_corrected_pending")
            )
            return self.get(s)
        undo_phase = self.session_quotes and self.session_quotes.record(
            q, clock(), defer_flush=True
        )
        before = (self.quotes.get(s), self.dirty.get(s), self.checked.get(s))
        prior_sync = self.last_sync
        accepted = self._save_top(q, old, revision, stream=stream)
        if (
            blocked
            or (self.session_quotes and len(self.session_quotes.pending) >= 180)
            or (
                accepted is q
                and (time.monotonic() - self.last_flush >= 5 or len(self.dirty) > 256)
            )
        ):
            try:
                self.flush(recover=s if blocked else None)
            except BaseException:
                # A synchronous write failure must not let a previously queued
                # projection acknowledge the partially staged event in memory.
                for cache, prior in zip(
                    (self.quotes, self.dirty, self.checked), before
                ):
                    if prior is None:
                        cache.pop(s, None)
                    else:
                        cache[s] = prior
                self.last_sync = prior_sync
                if undo_phase:
                    undo_phase()
                raise
        if len(self.quotes) > 512:
            self.quotes.popitem(last=False)
        if self.history and trade_ref:
            self.history.remember_original(
                trade_ref, instant(q["eventTime"]), q["price"]
            )
        if undo_phase and push_session:
            self.schedule_session_push(s)
        return accepted

    def _save_top(self, q, old, revision, *, stream):
        s = q["symbol"]
        if old and (
            old["eventTime"] > q["eventTime"]
            or (stream and old["eventTime"] == q["eventTime"])
        ):
            return old
        if old and old["eventTime"] == q["eventTime"]:
            new_identity, previous_identity = quote_ref(q), quote_ref(old)
            if (
                new_identity or previous_identity
            ) and new_identity != previous_identity:
                # v3 only records microseconds. Different executions at an
                # indistinguishable clock are not ordered by HTTP arrival.
                return old
        if old and old.get("tradingDate") == q.get("tradingDate"):
            for k in ("previousClose", "baselineDate", "open", "high", "low", "volume"):
                if q.get(k) is None:
                    q[k] = old.get(k)
        q = calc(q)
        if revision:
            q.update(quoteRevision=revision, quoteIntegrity="verified")
            ttl, previous = self.checked.get(s, (0, None))
            if previous == "invalidated_trade_repeated":
                self.checked[s] = (ttl, None)
        self.quotes[s] = q
        self.quotes.move_to_end(s)
        self.dirty[s] = q
        self.last_sync = q["receivedAt"]
        return q

    def _write_pending(self, *, hidden=None):
        wanted = [
            q
            for s, q in self.dirty.items()
            if s != hidden and not self.integrity.state(s)[1]
        ]
        if wanted:
            self.db.write_quotes(wanted)
        if self.session_quotes and self.session_quotes.pending:
            self.session_quotes.write_pending()

    def _finish_flush(self):
        self.dirty.clear()
        if self.session_quotes:
            self.session_quotes.pending.clear()
        self.last_flush = time.monotonic()

    def flush(self, *, recover=None):
        if self.dirty or (self.session_quotes and self.session_quotes.pending):
            with self.db.tx():
                if recover:
                    revision = self.integrity.recover(recover)
                    self.dirty[recover].update(
                        quoteRevision=revision, quoteIntegrity="verified"
                    )
                self._write_pending()
            self._finish_flush()

    def reject_trade(self, s, rejection, *, notice=False):
        if observation_fault(rejection.event_at, clock()):
            return False
        old = self.get(s)
        old_ref = quote_ref(old)
        _, before = self.integrity.state(s)
        same = bool(old_ref and old_ref == rejection.ref)
        possible = False
        if old and not old_ref:
            observed = instant(old.get("eventTime"))
            # Pre-metadata caches have no provable original ID. An equal REST
            # event time is enough to quarantine, or a same NYC day legacy
            # quote not later than this notice with no contradictory venue.
            if observed:
                possible = (not notice and observed == rejection.event_at) or (
                    notice
                    and observed <= rejection.event_at
                    and observed.astimezone(NY).date()
                    == rejection.event_at.astimezone(NY).date()
                    and old.get("tradeExchange") in (None, rejection.ref.exchange)
                )
        hide = same or possible or (not notice and not old)
        key = rejection.ref
        was_invalid = self.integrity.invalid(key)
        with self.db.tx():
            rev = self.integrity.mark(s, key, rejection.reason, hide)
            recorded = self._record_rejection(s, rejection, old, same, notice)
            # Make the newer, now-invalid phase identity and history hold
            # durable with the quote barrier before emitting either control.
            self._write_pending(hidden=s if hide else None)
        self._finish_flush()
        if recorded:
            day, integrity_at = recorded
            history_event = {
                "type": "history-invalidate",
                "symbol": s,
                "affectedTradingDate": day,
                "historyIntegrityAt": iso(integrity_at),
                "source": "alpaca",
                "feed": "iex",
                "sessionFilter": "regular",
            }
            for p in self.peers:
                if s in p.symbols:
                    p.emit(history_event)
            ctrl = self.history.closed_observation(s, old or {}, integrity_at)
            if ctrl.get("regularCloseUnavailableReason"):
                for p in self.peers:
                    if s in p.symbols:
                        p.emit({"type": "snapshot", "items": [dict(symbol=s, **ctrl)]})
        scoped = None
        if self.session_quotes and not was_invalid and key:
            pending = self.session_pushes.pop(s, None)
            if pending:
                pending.cancel()
            scoped = self.session_control(s)
        if rev is None or before:
            if scoped:
                for p in self.peers:
                    if s in p.symbols:
                        p.emit({"type": "snapshot", "items": [scoped]})
            return False
        self.dirty.pop(s, None)
        self.quotes.pop(s, None)
        self.checked.pop(s, None)
        payload = self.integrity.packet(s)
        if scoped:
            # Send the new cancellation and the matching independent phase
            # evidence together. Do not briefly restore an aborted reference.
            payload.update(scoped)
        for p in self.peers:
            if s in p.symbols:
                p.emit({"type": "snapshot", "items": [payload]})
        if notice and s in self.desired():
            self.refresh_needed.add(s)
            if not self.refresh_task or self.refresh_task.done():
                self.refresh_task = asyncio.create_task(self.refresh_integrity())
        return True

    def _record_rejection(self, s, rejection, old, same, notice):
        key = rejection.ref
        if self.history and (key or not notice):
            day = key.day if key else str(rejection.event_at.astimezone(NY).date())
            prior = self.history.original_trade(key) if key else None
            if same:
                original, price = instant(old["eventTime"]), old["price"]
            elif prior:
                original, price = prior
            elif (
                key
                and not notice
                and rejection.reason in ("trade_canceled", "trade_incorrect")
            ):
                # This is the rejected original trade's REST execution t, not
                # a WS modification timestamp. Require the same proven ID.
                original, price = rejection.event_at, rejection.price
            else:
                original, price = None, None
            if (
                observation_fault(original, clock())
                or number(price, positive=True) is None
            ):
                original, price = None, None
            integrity_at = clock()
            recorded = self.history.record_trade_review(
                s,
                day,
                f"{key.exchange}:{key.ident}" if key else str(original),
                integrity_at,
                original,
                price,
            )
            if recorded:
                return day, integrity_at
        return None

    def trade_notice(self, x):
        s = x.get("S")
        kind = x.get("T")
        when = instant(x.get("t"))
        if not isinstance(s, str) or s not in self.confirmed or s not in self.desired():
            return
        if kind == "x" and x.get("a") in ("C", "E"):
            ident = x.get("i")
            why = "trade_canceled" if x["a"] == "C" else "trade_incorrect"
        elif kind == "c":
            ident = x.get("oi")
            why = "trade_corrected_pending"
        else:
            return
        k = ref(s, x.get("x"), ident, when)
        if k:
            self.reject_trade(
                s,
                Rejected(k, when, why),
                notice=True,
            )

    async def refresh_integrity(self):
        # One batched refresh consumer and one call per 5s at most. Provider's
        # existing fixed HTTP endpoint, rolling budget, and per-symbol TTL apply.
        while self.refresh_needed:
            await asyncio.sleep(
                max(0.1, self.next_integrity_refresh - time.monotonic())
            )
            interest = set(self.desired())
            todo = sorted(self.refresh_needed & interest)[: self.limit]
            self.refresh_needed.clear()
            if not todo:
                return
            self.next_integrity_refresh = time.monotonic() + 5
            results = await self.snapshots(todo)
            indexed = {q["symbol"]: q for q in results}
            for p in self.peers:
                visible = [indexed[s] for s in p.symbols if s in indexed]
                if visible:
                    p.emit({"type": "snapshot", "items": visible})

    def independent_valid_quote(self, s, rejected=None):
        q = self.get(s)
        identity = quote_ref(q)
        return bool(
            identity
            and (rejected is None or identity != rejected)
            and q.get("quoteIntegrity") == "verified"
            and not self.integrity.invalid(identity)
        )

    async def snapshots(self, syms):
        async with self.rest_lock:
            for s in syms:
                self.quarantine_legacy_pair(s)
            # Catch repeated missing/failed symbols for the same TTL as usable snapshots.
            check = time.monotonic()
            todo = [s for s in syms if self.checked.get(s, (0, None))[0] <= check]
            delivered = set()
            if todo:
                try:
                    begun = {s: self.integrity.state(s)[0] for s in todo}
                    rows = await self.p.snapshots(todo)
                    rejects = getattr(rows, "rejected", {})
                    expires = time.monotonic() + 5
                    for s in todo:
                        if begun[s] != self.integrity.state(s)[0]:
                            self.checked[s] = (time.monotonic(), None)
                            continue
                        if s in rejects:
                            rr = rejects[s]
                            self.reject_trade(s, rr)
                            retained = self.get(s)
                            newer = (
                                retained
                                and rr.event_at
                                and instant(retained["eventTime"]) > rr.event_at
                            )
                            safe = (
                                self.independent_valid_quote(s, rr.ref)
                                if rr.ref
                                else False
                            )
                            self.checked[s] = (
                                expires,
                                None if newer or safe else rr.reason,
                            )
                            continue
                        q = rows.get(s)
                        if q and not iex_venue(q):
                            self.checked[s] = (expires, "invalid_trade_venue")
                            continue
                        reason = (
                            observation_fault(instant(q.get("eventTime")), clock())
                            if q
                            else "no_data"
                        )
                        if q and not reason:
                            k = quote_ref(q)
                            if self.integrity.invalid(k):
                                reason = (
                                    None
                                    if self.independent_valid_quote(s, k)
                                    else "invalidated_trade_repeated"
                                )
                                q = None
                        if q and not reason:
                            saved = self.save(q)
                            if saved and saved["eventTime"] == q["eventTime"]:
                                delivered.add(s)
                        self.checked[s] = (expires, reason)
                except Upstream as exc:
                    expires = time.monotonic() + 5
                    for s in todo:
                        self.checked[s] = (expires, exc.kind)
            if len(self.checked) > 2000:
                self.checked = {s: v for s, v in self.checked.items() if v[0] > check}
            items = []
            for s in syms:
                current = clock()
                pending = self.integrity.packet(s)
                if pending:
                    scoped = (
                        self.session_quotes.display(s, current)
                        if self.session_quotes
                        else {}
                    )
                    items.append(dict(pending, **scoped))
                    continue
                q = self.get(s)
                scoped = (
                    self.session_quotes.display(s, current)
                    if q and self.session_quotes
                    else {}
                )
                if q and self.history:
                    q.update(self.history.closed_observation(s, q, current))
                q = public_quote(q) if q else q
                reason = self.checked[s][1]
                if (
                    reason == "invalidated_trade_repeated"
                    and self.independent_valid_quote(s)
                ):
                    reason = None
                if not q:
                    items.append({"symbol": s, "error": reason or "no_data"})
                elif reason:
                    items.append(
                        dict(q, isStale=True, isCached=True, error=reason, **scoped)
                    )
                else:
                    items.append(dict(q, isCached=s not in delivered, **scoped))
            return items

    async def _wait_retry(self):
        # Selection and socket activity may close an idle connection. They must
        # not make a provider connection-limit retry happen before its deadline.
        while self.desired():
            remaining = self.reconnect_after - time.monotonic()
            if remaining <= 0:
                return
            self.changed.clear()
            try:
                await asyncio.wait_for(self.changed.wait(), remaining)
            except TimeoutError:
                return

    def status(self, value, reason=None):
        if value != "live":
            self.clear_session_pushes()
        self.state = value
        self.reason = reason
        for p in self.peers:
            p.emit({"type": "status", "stream": value, "reason": reason})

    def trade(self, x):
        s = x.get("S")
        t = instant(x.get("t"))
        price = number(x.get("p"), positive=True)
        if (
            not iex_venue(x)
            or update_fault(x)
            or ("i" in x and not valid_trade_id(x["i"]))
        ):
            return
        now = clock()
        if (
            observation_fault(t, now)
            or price is None
            or s not in self.confirmed
            or s not in self.desired()
        ):
            return
        old = self.get(s)
        date = str(t.astimezone(NY).date())
        ts = iso(t)
        if (
            old
            and old["eventTime"] == ts
            and "corrected" not in (x.get("u"), old.get("tradeUpdate"))
        ):
            return
        publish = not old or old["eventTime"] < ts
        current = old if old and old["tradingDate"] == date else {}
        # Venue identifies an execution, not the issuer or trading day.
        current.pop("tradeExchange", None)
        current.pop("venueCode", None)
        if "x" in x:
            current.update(tradeExchange=x["x"], venueCode=x["x"])
        q = self.save(
            dict(
                current,
                symbol=s,
                price=price,
                previousClose=current.get("previousClose"),
                baselineDate=current.get("baselineDate"),
                currency="USD",
                feed="iex",
                source="alpaca",
                tradeId=x.get("i"),
                tradeUpdate=x.get("u"),
                eventTime=ts,
                receivedAt=iso(now),
                session=session(t, self.p.cal),
                isStale=(now - t).total_seconds() > 120,
                isMock=False,
                tradingDate=date,
                delaySeconds=None,
            ),
            stream=True,
            push_session=True,
        )
        if not publish or not q or q["eventTime"] != ts:
            return
        for p in self.peers:
            if s in p.symbols:
                p.emit(dict(public_quote(q), type="trade"))

    async def run(self):
        retry = 1
        try:
            while self.desired():
                await self._wait_retry()
                if not self.desired():
                    break
                self.changed.clear()
                self.confirmed.clear()
                self.status("connecting")
                try:
                    async with self.p.open_stream() as ws:
                        await self.p.authenticate(ws)
                        self.status("connecting", "awaiting_subscription")
                        sent = set()
                        while self.desired():
                            self.changed.clear()
                            want = set(self.desired())
                            add = want - sent
                            remove = sent - want
                            if remove:
                                await ws.send(
                                    json.dumps(
                                        {
                                            "action": "unsubscribe",
                                            "trades": sorted(remove),
                                            "bars": sorted(remove),
                                        }
                                    )
                                )
                            if add:
                                await ws.send(
                                    json.dumps(
                                        {
                                            "action": "subscribe",
                                            "trades": sorted(add),
                                            "bars": sorted(add),
                                        }
                                    )
                                )
                            sent = want
                            # Await both upstream traffic and selection changes even on quiet market days.
                            packet = asyncio.ensure_future(ws.recv())
                            change = asyncio.create_task(self.changed.wait())
                            try:
                                ready, _ = await asyncio.wait(
                                    (packet, change),
                                    timeout=20,
                                    return_when=asyncio.FIRST_COMPLETED,
                                )
                                if packet not in ready:
                                    continue
                                msg = json.loads(packet.result())
                            finally:
                                for task in (packet, change):
                                    if not task.done():
                                        task.cancel()
                                await asyncio.gather(
                                    packet, change, return_exceptions=True
                                )
                            if not isinstance(msg, list):
                                raise Upstream("stream_protocol")
                            for x in msg:
                                if not isinstance(x, dict):
                                    continue
                                if x.get("T") == "error":
                                    raise stream_error(x.get("code"))
                                if x.get("T") == "subscription":
                                    self.confirmed = set(x.get("trades", [])) & sent
                                    retry = 1
                                    self.status(
                                        "live" if self.confirmed else "connecting"
                                    )
                                    if self.history and self.confirmed:
                                        self.history.wake()
                                    for p in self.peers:
                                        self.ack(p)
                                elif x.get("T") == "t":
                                    self.trade(x)
                                elif x.get("T") in ("c", "x"):
                                    self.trade_notice(x)
                                elif x.get("T") == "b" and x.get("S") in self.confirmed:
                                    from .market import bar

                                    b = bar(x)
                                    if b and not observation_fault(
                                        instant(b["time"]), clock()
                                    ):
                                        for p in self.peers:
                                            if x["S"] in p.symbols:
                                                p.emit(
                                                    {
                                                        "type": "bar",
                                                        "symbol": x["S"],
                                                        "feed": "iex",
                                                        "source": "alpaca",
                                                        "session": session(
                                                            instant(b["time"]),
                                                            self.p.cal,
                                                        ),
                                                        "tradingDate": str(
                                                            instant(b["time"])
                                                            .astimezone(NY)
                                                            .date()
                                                        ),
                                                        "bar": b,
                                                    }
                                                )
                except (
                    Upstream,
                    OSError,
                    TimeoutError,
                    ValueError,
                    WebSocketException,
                ) as exc:
                    reason = (
                        exc.kind if isinstance(exc, Upstream) else "stream_unavailable"
                    )
                    if isinstance(exc, InvalidStatus):
                        reason = failure(exc.response.status_code).kind
                    if reason in ("connection_limit", "provider_rate_limit"):
                        self.reconnect_after = max(
                            self.reconnect_after, time.monotonic() + max(30, retry)
                        )
                    self.confirmed.clear()
                    self.status("offline", reason)
                    for p in self.peers:
                        self.ack(p)
                    if reason in (
                        "provider_not_configured",
                        "provider_auth",
                        "feed_not_entitled",
                    ):
                        return
                    self.changed.clear()
                    if not self.desired():
                        break
                    if reason in ("connection_limit", "provider_rate_limit"):
                        retry = min(60, retry * 2)
                        continue
                    delay = retry
                    try:
                        await asyncio.wait_for(
                            self.changed.wait(), delay + random.uniform(0, 0.3)
                        )
                    except TimeoutError:
                        pass
                    retry = min(60, retry * 2)
        finally:
            self.confirmed.clear()
            self.clear_session_pushes()
            self.flush()
            if not self.desired():
                self.status("idle")

    async def close(self):
        if self.refresh_task and not self.refresh_task.done():
            self.refresh_task.cancel()
            await asyncio.gather(self.refresh_task, return_exceptions=True)
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        self.clear_session_pushes()
        self.flush()
