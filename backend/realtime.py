"""Exactly one upstream stream; downstream selections and sequence numbers are private."""

import asyncio
from collections import OrderedDict
import json
import random
import time
import uuid
from .market import NY, calc, clock, instant, iso, number, session, observation_fault
from .providers import Upstream, stream_error, failure
from websockets.exceptions import WebSocketException, InvalidStatus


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
        self.last_flush = 0
        self.history = None
        self.session_quotes = None
        self.reconnect_after = 0.0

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
        now = clock()
        q = self.quotes.get(s)
        observed = instant(q.get("eventTime")) if q else None
        if observation_fault(observed, now):
            q = self.db.quote(s)
            observed = instant(q.get("eventTime")) if q else None
        if not q or observation_fault(observed, now):
            return None
        age = (now - observed).total_seconds()
        current = session(now, self.p.cal)
        if (
            current == "unknown"
            and getattr(self.p, "cal_span", None) == now.astimezone(NY).date()
        ):
            current = "closed"
        return dict(
            q,
            eventAgeSeconds=max(0, age),
            marketNow=current,
            streamState=self.state,
            isStale=age < 0 or (current != "closed" and age > 120),
            **self.db.identity(s),
        )

    def save(self, q):
        s = q["symbol"]
        old = self.get(s)
        if observation_fault(instant(q.get("eventTime")), clock()):
            return old
        if self.session_quotes:
            self.session_quotes.record(q, clock())
        if old and old["eventTime"] > q["eventTime"]:
            return old
        if old and old.get("tradingDate") == q.get("tradingDate"):
            for k in ("previousClose", "baselineDate", "open", "high", "low", "volume"):
                if q.get(k) is None:
                    q[k] = old.get(k)
        q = calc(q)
        self.quotes[s] = q
        self.quotes.move_to_end(s)
        self.dirty[s] = q
        if len(self.quotes) > 512:
            self.quotes.popitem(last=False)
        self.last_sync = q["receivedAt"]
        if time.monotonic() - self.last_flush >= 5 or len(self.dirty) > 256:
            self.flush()
        return q

    def flush(self):
        if self.dirty:
            self.db.write_quotes(list(self.dirty.values()))
            self.dirty.clear()
        if self.session_quotes:
            self.session_quotes.flush()
        self.last_flush = time.monotonic()

    async def snapshots(self, syms):
        async with self.rest_lock:
            # Catch repeated missing/failed symbols for the same TTL as usable snapshots.
            check = time.monotonic()
            todo = [s for s in syms if self.checked.get(s, (0, None))[0] <= check]
            delivered = set()
            if todo:
                try:
                    rows = await self.p.snapshots(todo)
                    expires = time.monotonic() + 5
                    for s in todo:
                        q = rows.get(s)
                        reason = (
                            observation_fault(instant(q.get("eventTime")), clock())
                            if q
                            else "no_data"
                        )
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
                q = self.get(s)
                scoped = (
                    self.session_quotes.display(s, current)
                    if q and self.session_quotes
                    else {}
                )
                if q and self.history:
                    q.update(self.history.closed_observation(s, q, current))
                reason = self.checked[s][1]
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
        self.state = value
        self.reason = reason
        for p in self.peers:
            p.emit({"type": "status", "stream": value, "reason": reason})

    def trade(self, x):
        s = x.get("S")
        t = instant(x.get("t"))
        price = number(x.get("p"), positive=True)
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
        if old and old["eventTime"] == ts:
            return
        publish = not old or old["eventTime"] < ts
        current = old if old and old["tradingDate"] == date else {}
        q = self.save(
            dict(
                current,
                symbol=s,
                price=price,
                previousClose=current.get("previousClose"),
                baselineDate=current.get("baselineDate"),
                currency="USD",
                venueCode=x.get("x") if x.get("x") == "V" else None,
                feed="iex",
                source="alpaca",
                eventTime=ts,
                receivedAt=iso(now),
                session=session(t, self.p.cal),
                isStale=(now - t).total_seconds() > 120,
                isMock=False,
                tradingDate=date,
                delaySeconds=None,
            )
        )
        if not publish or not q or q["eventTime"] != ts:
            return
        for p in self.peers:
            if s in p.symbols:
                p.emit(dict(q, type="trade"))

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
            self.flush()
            if not self.desired():
                self.status("idle")

    async def close(self):
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        self.flush()
