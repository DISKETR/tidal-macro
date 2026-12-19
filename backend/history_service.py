"""Durable private history. Coverage means provider page exhaustion, not every minute traded."""

import asyncio
import datetime as dt
from dataclasses import dataclass, replace
from collections import OrderedDict
import calendar as month_calendar
from .market import NY, RANGES, clock, instant, iso, number
from .providers import Upstream
from .history_store import HistoryStore
from .history_read_evidence import RegularReadEvidence

FETCH_TIMEOUT_SECONDS = 35
EMPTY_CORRECTION = "empty_correction_retained"
EMPTY_RETRY_SECONDS = 120
UNKNOWN_MINUTE = "history_original_minute_unverified"
RECENT_TRADE_IDENTITIES = 4096
TICK = {"1Min": 60, "5Min": 300, "1Day": 86400, "1Week": 604800, "1Month": 31 * 86400}


@dataclass(frozen=True)
class Window:
    symbol: str
    range: str
    timeframe: str
    start: str
    end: str
    session_filter: str
    window_key: str
    trading_day: str | None = None
    source: str = "alpaca"
    feed: str = "iex"
    adjustment: str = "raw"

    @property
    def key(self):
        return (
            self.symbol,
            self.source,
            self.feed,
            self.timeframe,
            self.adjustment,
            self.session_filter,
        )


def plan(s, r, now, cal, day=None):
    d = now.astimezone(NY).date()
    days, frame = RANGES[r]
    if r in ("1D", "1W"):
        available = [
            (k, p) for k, p in cal.items() if p[0] < now and (day is None or k == day)
        ]
        if not available:
            raise Upstream("calendar_unavailable")
        last, (op, cl) = max(available)
        lo = (
            op
            if r == "1D"
            else dt.datetime.combine(last - dt.timedelta(days=6), dt.time(), NY)
        )
        hi = min(now, cl)
        return Window(
            s, r, frame, iso(lo), iso(hi), "regular", f"{r}:{last}", str(last)
        )
    first = (
        dt.date(d.year, 1, 1)
        if r == "YTD"
        else dt.date(2016, 1, 1)
        if r == "ALL"
        else d - dt.timedelta(days=days)
    )
    lo = dt.datetime.combine(first, dt.time(), NY)
    return Window(s, r, frame, iso(lo), iso(now), "provider_bar", r)


def regular_calendar_window(w, cal, proof):
    """Project the existing verified schedule, never derive a session from bars."""
    expected = {"1D": "1Min", "1W": "5Min"}.get(w.range)
    if expected is None or w.key[1:] != ("alpaca", "iex", expected, "raw", "regular"):
        return None
    start, end = instant(w.start), instant(w.end)
    if start is None or end is None or start >= end or not isinstance(cal, dict):
        return None
    day_start, day_end = start.astimezone(NY).date(), end.astimezone(NY).date()
    if str(day_end) != w.trading_day or proof is None:
        return None
    checked, blocked = proof
    if any(day_start <= day <= day_end for day in blocked):
        return None  # not a holiday/no-trade inference
    accepted = []
    for day, span in cal.items():
        if type(day) is not dt.date or not isinstance(span, (tuple, list)) or len(span) != 2:
            return None
        op, cl = span
        if any(not isinstance(t, dt.datetime) or t.utcoffset() is None for t in span):
            return None
        # Normalize to instants; do not compare two local fold times as if
        # they were a single ambiguous clock value.
        op, cl = (t.astimezone(dt.timezone.utc) for t in span)
        if op.astimezone(NY).date() != day or cl.astimezone(NY).date() != day or op >= cl:
            return None
        if op >= end or cl <= start:
            continue
        if checked.get(day) != (op, cl):
            return None
        accepted.append((day, op, cl))
    accepted.sort()
    if not accepted or str(accepted[-1][0]) != w.trading_day:
        return None
    last, op, cl = accepted[-1]
    window_start = op if w.range == "1D" else dt.datetime.combine(
        last - dt.timedelta(days=6), dt.time(), NY
    )
    if (
        window_start.astimezone(dt.timezone.utc) != start
        or end > cl
        or len(accepted) > (1 if w.range == "1D" else 7)
    ):
        return None
    # Keep actual source endpoints even when request end is earlier (intraday).
    # The half-open filter does not imply that any particular session traded.
    return {
        "timeZone": NY.key,
        "sessions": [
            {"tradingDate": str(day), "opensAt": iso(o), "closesAt": iso(c)}
            for day, o, c in accepted
        ],
    }


def _sparse(w, rows, cal):
    """Detect visible spacing, but not beyond verified regular slots and never promise missing trades."""
    if w.range not in ("1D", "1W") or not rows:
        return False
    step = TICK[w.timeframe]
    prior = None
    for b in rows:
        t = instant(b["time"])
        if (
            prior
            and t.astimezone(NY).date() == prior.astimezone(NY).date()
            and (t - prior).total_seconds() > step
        ):
            return True
        prior = t
    lo = instant(w.start)
    hi = instant(w.end)
    if w.range == "1D":
        return (instant(rows[0]["time"]) - lo).total_seconds() >= step or (
            hi - instant(rows[-1]["time"])
        ).total_seconds() > 2 * step
    # Weekends/holidays excluded by calendar; a weekday without rows may be illiquid.
    found = {instant(b["time"]).astimezone(NY).date() for b in rows}
    return any(
        max(op, lo) + dt.timedelta(seconds=step) < min(cl, hi) and day not in found
        for day, (op, cl) in cal.items()
    )


class History:
    def __init__(self, store, p, now=clock):
        self.db = HistoryStore(store)
        self.p = p
        self.now = now
        self.locks = [asyncio.Lock() for _ in range(32)]
        self.cal_lock = asyncio.Lock()
        self.task = None
        self.signal = asyncio.Event()
        self.tick = 0
        self.old_calendar_date, self.old_rows = self.db.calendar()
        self.originals = OrderedDict()
        self.regular_evidence = RegularReadEvidence()
        self.proof_attempts = OrderedDict()

    async def calendar(self, now):
        from .market import sessions

        async with self.cal_lock:
            current = now.astimezone(NY).date()
            old = sessions(self.old_rows)
            try:
                got = await self.p.calendar(now)
                if self.p.cal_span == current:
                    if str(current) != self.old_calendar_date:
                        rows = [
                            {
                                "date": str(d),
                                "open": v[0].strftime("%H:%M"),
                                "close": v[1].strftime("%H:%M"),
                            }
                            for d, v in got.items()
                        ]
                        self.db.save_calendar(str(current), rows)
                        self.old_calendar_date = str(current)
                        self.old_rows = rows
                    return got
                if self.old_calendar_date == str(current):
                    self.p.cal = old
                    self.p.cal_span = current
                    return old
                raise Upstream("calendar_stale")
            except Upstream:
                if self.old_calendar_date == str(current):
                    self.p.cal = old
                    self.p.cal_span = current
                    return old
                raise

    def remember_original(self, key, original, price):
        # A bounded, memory-only identity ledger. It records already validated
        # executions, not notice t or rejected snapshots, and never writes ticks.
        if not key or not original or number(price, positive=True) is None:
            return
        observation = (original, price)
        if key in self.originals and self.originals[key] != observation:
            # Contradictory duplicate identity is not adequate execution proof.
            observation = None
        self.originals[key] = observation
        self.originals.move_to_end(key)
        if len(self.originals) > RECENT_TRADE_IDENTITIES:
            self.originals.popitem(last=False)

    def original_trade(self, key):
        return self.originals.get(key)

    def record_trade_review(self, s, day, key, received, original=None, price=None):
        minute = iso(original.replace(second=0, microsecond=0)) if original else None
        if self.db.review(
            s, day, key, iso(received), minute, number(price, positive=True)
        ):
            self.wake()
            return True
        return False

    def reviewed_windows(self, w):
        return self.db.pending(
            w.symbol,
            str(instant(w.start).astimezone(NY).date()),
            str(instant(w.end).astimezone(NY).date()),
        )

    @staticmethod
    def unknown(hold):
        return not hold["minute_at"] or hold["rejected_price"] is None

    @staticmethod
    def bucket_dates(w, t):
        day = t.astimezone(NY).date()
        last = day
        if w.timeframe == "1Week":
            last = day + dt.timedelta(days=6)
        if w.timeframe == "1Month":
            day = day.replace(day=1)
            last = day.replace(day=month_calendar.monthrange(day.year, day.month)[1])
        return str(day), str(last)

    def bar_blockers(self, w, b, cov, holds):
        stamp = instant(b["time"])
        lo, hi = self.bucket_dates(w, stamp)
        # The original timestamp (never notice.t) bounds minute candles; the
        # affected New York day bounds daily, weekly and monthly aggregates.
        # A later response containing the same exposed price isn't proof of
        # correction at any resolution; another valid trade at the same price
        # can conservatively keep just this bucket unverified.
        prices = (b.get("open"), b.get("high"), b.get("low"), b.get("close"))
        return {
            v["trading_day"]
            for v in holds
            if lo <= v["trading_day"] <= hi
            and (
                self.unknown(v)
                or not cov
                or cov["refreshed_at"] <= v["notice_at"]
                or (
                    v["rejected_price"] in prices
                    and (
                        w.timeframe not in ("1Min", "5Min")
                        or stamp
                        <= instant(v["minute_at"])
                        < stamp + dt.timedelta(seconds=TICK[w.timeframe])
                    )
                )
            )
        }

    def checked_bars(self, w, bars, cov, holds):
        if not holds:
            return bars
        return [b for b in bars if not self.bar_blockers(w, b, cov, holds)]

    def checked_close(self, w, close, cov, holds):
        if not close:
            return None
        return close if self.checked_bars(w, [close], cov, holds) else None

    @staticmethod
    def daily_source_observed(bar, request_started_at, cov, holds, *, requested_end=None, known_now=None):
        """The exact row was returned after its NY day, not an official final close."""
        if not request_started_at or not cov:
            return None
        try:
            bucket = instant(bar["time"]).astimezone(NY)
            row_observed = instant(request_started_at)
            window_end = instant(cov["end_at"])
            if requested_end is not None:
                window_end = min(window_end, instant(requested_end))
            through = window_end.astimezone(NY).date()
            as_of = instant(cov["refreshed_at"])
            day = bucket.date()
            if (
                bucket.time() != dt.time()
                or row_observed.astimezone(NY).date() <= day
                or through <= day
                or row_observed > as_of
                or (known_now is not None and row_observed > known_now)
                # A current/replayed notice is not a provider-specific proof
                # that an affected daily volume no longer counts the old print.
                or any(h["trading_day"] == str(day) for h in holds)
            ):
                return None
            o, h, l, c = (number(bar.get(k), positive=True) for k in ("open", "high", "low", "close"))
            if None in (o, h, l, c) or h < max(o, c) or l > min(o, c):
                return None
            return iso(row_observed)
        except (KeyError, ValueError, TypeError, OverflowError):
            return None

    def build(
        self, w, cal, state, error=None, *, calendar_day=None, calendar_proof=None, regular_read=None
    ):
        cov = self.db.coverage(w)
        daily = w.key[1:] == ("alpaca", "iex", "1Day", "raw", "provider_bar")
        regular = w.session_filter == "regular"
        raw = self.db.bars(w.key, w.start, w.end, include_observation=daily or regular)
        holds = self.reviewed_windows(w)
        rows = self.checked_bars(w, raw, cov, holds)
        pending_days = {
            v["trading_day"]
            for v in holds
            if self.unknown(v) or not cov or cov["refreshed_at"] <= v["notice_at"]
        }
        for bar in raw:
            pending_days.update(self.bar_blockers(w, bar, cov, holds))
        integrity_pending = bool(pending_days)
        if any(self.unknown(v) for v in holds) and not error:
            error = UNKNOWN_MINUTE
        elif integrity_pending and not error:
            error = "history_trade_reverification_pending"
        # If before a new open or moved into the next window, an earlier cache is never re-labelled as current.
        gap = (
            integrity_pending
            or error == EMPTY_CORRECTION
            or not cov
            or cov["start_at"] > w.start
            or (cov["end_at"] < w.end and error is not None)
        )
        daily_observations = {}
        if daily:
            eligible = state in ("provider", "cached") and not gap and not error
            known_now = self.now()
            for row in rows:
                stamp = row.pop("_request_started_at", None)
                if eligible:
                    source_seen = self.daily_source_observed(
                        row, stamp, cov, holds, requested_end=w.end, known_now=known_now
                    )
                    if source_seen:
                        daily_observations[row["time"]] = source_seen
        calendar = None
        if (
            calendar_day is not None
            and w.session_filter == "regular"
            and state in ("provider", "cached")
            and not gap
            and not error
            # A request can wait for its range lock or an upstream page across
            # NY midnight. Do not label that older calendar current on response.
            and calendar_day == self.now().astimezone(NY).date()
        ):
            calendar = regular_calendar_window(w, cal, calendar_proof)
        if regular and regular_read is not None:
            stamp, observed_rows = regular_read
            if cov is not None and cov["refreshed_at"] == stamp:
                # Use the coverage already read above, not another SQLite
                # query. An uncertified calendar cannot seed row attestations.
                self.regular_evidence.remember(
                    w.key, stamp, observed_rows if calendar is not None else None
                )
        regular_rows = None
        if calendar is not None:
            through = min(cov["end_at"], cov["refreshed_at"], w.end)
            regular_rows = self.regular_evidence.project(
                w.key, cov["refreshed_at"], through, rows
            )
        if regular:
            for row in rows:
                row.pop("_request_started_at", None)
        return {
            "symbol": w.symbol,
            "range": w.range,
            "source": w.source,
            "feed": w.feed,
            "adjustment": w.adjustment,
            "timeframe": w.timeframe,
            "sessionFilter": w.session_filter,
            "requestedStart": w.start,
            "requestedEnd": w.end,
            "tradingDate": w.trading_day,
            "bars": rows,
            **({"regularCalendar": calendar} if calendar is not None else {}),
            **({"regularBarEvidence": regular_rows} if regular_rows is not None else {}),
            **({"dailyObservedAfterNyDay": daily_observations} if daily_observations else {}),
            "coverageStatus": state,
            "refreshError": error,
            "fetchedThrough": min(cov["end_at"], w.end) if cov else None,
            "asOf": cov["refreshed_at"] if cov else None,
            "isCached": state != "provider",
            "isPartial": gap,
            "historyIntegrityPending": integrity_pending,
            "historyIntegrityAt": max((v["notice_at"] for v in holds), default=None),
            "historyAffectedTradingDates": sorted({v["trading_day"] for v in holds}),
            "historyPendingTradingDates": sorted(pending_days),
            "sparse": _sparse(w, rows, cal),
            "postCloseReconciled": bool(
                cov and cov["reconciled"] and not integrity_pending
            ),
        }

    async def get(self, s, r, day=None, *, scheduled=False):
        now = self.now()
        cal = {}
        calendar_day = calendar_proof = None
        try:
            if r in ("1D", "1W"):
                cal = await self.calendar(now)
                attestation = getattr(self.p, "calendar_projection", None)
                if attestation is not None and attestation[0] is cal:
                    calendar_day, calendar_proof = now.astimezone(NY).date(), attestation[1]
            w = plan(s, r, now, cal, day)
        except Upstream as e:
            if scheduled:
                raise
            frame = RANGES[r][1]
            old = self.db.latest((s, "alpaca", "iex", frame, "raw", "regular"))
            if not old:
                raise
            target = old["window_key"].split(":", 1)[-1]
            old_window = Window(
                s,
                r,
                frame,
                old["start_at"],
                old["end_at"],
                "regular",
                old["window_key"],
                target,
            )
            return dict(
                self.build(old_window, {}, "stale_calendar", e.kind), isPartial=True
            )
        async with self.locks[hash(w.key) % len(self.locks)]:
            return await self._get(
                w, now, cal, scheduled, calendar_day=calendar_day, calendar_proof=calendar_proof
            )

    def _needs_proof_read(self, w, now, cal, cov, calendar_day, calendar_proof):
        """Rebuild lost per-row evidence on a foreground read, never from SQLite alone."""
        if (
            not cov or w.range not in ("1D", "1W")
            or calendar_day != now.astimezone(NY).date()
            or cov["refreshed_at"] >= iso(now)
            or not regular_calendar_window(w, cal, calendar_proof)
        ):
            return False
        key = (w.key, w.window_key)
        previous = self.proof_attempts.get(key)
        if previous is not None and now - previous < dt.timedelta(seconds=60):
            return False
        through = min(w.end, cov["end_at"], cov["refreshed_at"])
        rows = self.db.bars(w.key, w.start, through, include_observation=True)
        proof = self.regular_evidence.project(w.key, cov["refreshed_at"], through, rows)
        # A provider conflict is known evidence and must stay withheld. It
        # is not a reason to bypass normal refresh intervals. A restarted
        # worker may already have read just the tail on a scheduled refresh.
        if proof is None:
            return True
        proven = len(proof["verifiedTimes"]) + len(proof["conflictingTimes"])
        # If a just-finished read crossed midnight the prior calendar was
        # rejected. Do not immediately repeat it under the next day's clock.
        if not proven and now - instant(cov["refreshed_at"]) < dt.timedelta(seconds=60):
            return False
        return proven < len(rows)

    async def _get(self, w, now, cal, scheduled, *, calendar_day=None, calendar_proof=None):
        def reply(state, error=None, *, regular_read=None):
            return self.build(
                w, cal, state, error, calendar_day=calendar_day, calendar_proof=calendar_proof,
                regular_read=regular_read,
            )

        cov = self.db.coverage(w)
        st = self.db.status(w)
        closed_due = False
        if w.range == "1D":
            _, close = cal[dt.date.fromisoformat(w.trading_day)]
            closed_due = now >= close + dt.timedelta(minutes=20)
        holds = self.reviewed_windows(w)
        if w.range == "1D" and any(self.unknown(v) for v in holds):
            # Full re-downloads of unauthenticated minute position don't prove
            # which original trade should not contribute. Keep the private
            # cached evidence and do not spend more provider budget on guesswork.
            return None if scheduled else reply("withheld", UNKNOWN_MINUTE)
        newer_notice = bool(
            holds
            and (
                not cov
                or any(
                    not self.unknown(v) and cov["refreshed_at"] <= v["notice_at"]
                    for v in holds
                )
            )
        )
        still_unsafe = bool(
            holds
            and any(
                self.bar_blockers(w, b, cov, holds)
                - {v["trading_day"] for v in holds if self.unknown(v)}
                for b in self.db.bars(w.key, w.start, w.end)
            )
        )
        if (
            cov
            and still_unsafe
            and not newer_notice
            and (now - instant(cov["refreshed_at"])).total_seconds() < 120
        ):
            return reply("cached", "history_trade_reverification_pending")
        fully_reconciled = (
            closed_due
            and cov
            and cov["reconciled"]
            and not newer_notice
            and not still_unsafe
        )
        restore = not scheduled and not holds and self._needs_proof_read(
            w, now, cal, cov, calendar_day, calendar_proof
        )
        if fully_reconciled and not restore:
            return reply("cached")
        full_correction = bool(closed_due)
        full_fetch = full_correction or newer_notice or still_unsafe or restore
        if st and st["error"]:
            ttl = EMPTY_RETRY_SECONDS if st["error"] == EMPTY_CORRECTION else 60
            if self.now() - instant(st["attempted_at"]) < dt.timedelta(seconds=ttl):
                if scheduled:
                    return None
                if (
                    st["error"] == EMPTY_CORRECTION
                    or cov
                    or self.db.bars(w.key, w.start, w.end)
                ):
                    return reply("cached_on_error", st["error"])
                raise Upstream(
                    st["error"], 429 if st["error"] == "provider_rate_limit" else 503
                )
        if not full_fetch and cov and cov["start_at"] <= w.start:
            age = now - instant(cov["refreshed_at"])
            ttl = 30 if w.range == "1D" else 300
            if age.total_seconds() < ttl:
                return reply("cached")
        fetch_start = w.start
        if (
            not full_fetch
            and cov
            and cov["start_at"] <= w.start
            and cov["end_at"] > w.start
        ):
            # Requery the two newest slots. Only older covered observations are reused.
            step = TICK[w.timeframe]
            fetch_start = max(
                w.start, iso(instant(cov["end_at"]) - dt.timedelta(seconds=2 * step))
            )
            # Aggregates may need a larger correction span at month/year boundaries.
        try:
            stamp = iso(self.now())
            if restore:
                key = (w.key, w.window_key)
                self.proof_attempts[key] = now
                self.proof_attempts.move_to_end(key)
                if len(self.proof_attempts) > 128:
                    self.proof_attempts.popitem(last=False)
            async with asyncio.timeout(FETCH_TIMEOUT_SECONDS):
                bars = await self.p.history_bars(replace(w, start=fetch_start), cal)
            if full_correction and not bars:
                raise Upstream(EMPTY_CORRECTION)
            self.db.observe(w, stamp, bars, full_correction)
        except (Upstream, TimeoutError) as e:
            kind = e.kind if isinstance(e, Upstream) else "history_timeout"
            self.db.fail(w, iso(self.now()), kind)
            if scheduled:
                return None
            if (
                kind != EMPTY_CORRECTION
                and not cov
                and not self.db.bars(w.key, w.start, w.end)
            ):
                raise Upstream(
                    kind, 429 if kind == "provider_rate_limit" else 503
                ) from None
            return reply("cached_on_error", kind)
        return reply("provider", regular_read=(stamp, bars))

    def closed_observation(self, s, q, now):
        # Keep the recent event and the closed regular session reference distinct. An
        # IEX minute-bar close is not a consolidated official closing auction print.
        if getattr(self.p, "cal_span", None) != now.astimezone(NY).date():
            return {}
        cal = self.p.cal
        candidate = [(day, period) for day, period in cal.items() if period[1] <= now]
        if not candidate:
            return {}
        day, (_, cl) = max(candidate)
        w = plan(s, "1D", now, cal, day)
        cov = self.db.coverage(w)
        close = self.db.last_bar(w)
        holds = self.reviewed_windows(w)
        if holds:
            if (
                not cov
                or not cov["reconciled"]
                or not close
                or not self.checked_close(w, close, cov, holds)
            ):
                return {
                    "regularCloseUnavailableReason": "history_trade_reverification_pending",
                    "regularCloseIntegrityAt": max(v["notice_at"] for v in holds),
                }
            # A post-cancellation close comes only from an eligible, freshly
            # reconciled provider observation, never an older provisional tick.
            return dict(
                regularClose=close["close"],
                regularCloseDate=str(day),
                regularClosePriceTime=close["time"],
                regularCloseAsOf=iso(cl),
                regularCloseBasis="iex_last_regular_minute",
                regularCloseReconciled=True,
                regularCloseUnavailableReason=None,
                regularCloseIntegrityAt=cov["refreshed_at"],
                regularCloseObservationAgeSeconds=max(
                    0, (cl - instant(close["time"])).total_seconds()
                ),
            )
        tx = instant(q.get("eventTime"))
        trade_ok = (
            q.get("tradingDate") == str(day)
            and q.get("session") == "regular"
            and isinstance(q.get("price"), (float, int))
            and tx is not None
            and w.start <= iso(tx) < w.end
        )
        reconciled = bool(cov and cov["reconciled"])
        bar_t = instant(close["time"]) if close else None
        # A reconciled minute's close covers the whole minute, not just its start.
        # Otherwise prefer a later valid transaction to a known older partial bar.
        if trade_ok and (
            not bar_t or tx >= bar_t + dt.timedelta(seconds=60 if reconciled else 0)
        ):
            value, observed, basis, vetted = (
                q["price"],
                tx,
                "last_known_iex_regular_trade",
                False,
            )
        elif close:
            value, observed = close["close"], bar_t
            basis = (
                "iex_last_regular_minute"
                if reconciled
                else "last_known_iex_regular_minute"
            )
            vetted = reconciled
        else:
            return {}
        return dict(
            regularClose=value,
            regularCloseDate=str(day),
            regularClosePriceTime=iso(observed),
            regularCloseAsOf=iso(cl),
            regularCloseBasis=basis,
            regularCloseReconciled=vetted,
            regularCloseUnavailableReason=None,
            regularCloseIntegrityAt=cov["refreshed_at"] if cov else iso(observed),
            regularCloseObservationAgeSeconds=max(0, (cl - observed).total_seconds()),
        )

    def wake(self):
        self.signal.set()

    async def maintain_once(self, symbols):
        chosen = list(dict.fromkeys(symbols()))
        if not chosen:
            return
        try:
            now = self.now()
            cal = await self.calendar(now)
            days = [
                d
                for d, (op, cl) in sorted(cal.items(), reverse=True)
                if now >= cl + dt.timedelta(minutes=20)
            ][:3]
            current = now.astimezone(NY).date()
            if current in cal and cal[current][0] < now < cal[current][1]:
                days.insert(0, current)
            start = self.tick % len(chosen)
            count = min(6, len(chosen))
            self.tick += count
            for s in (chosen + chosen)[start : start + count]:
                for d in days:
                    await self.get(s, "1D", d, scheduled=True)
        except Upstream:
            pass

    async def maintain(self, symbols):
        # Bounded across restarts, sleep and provider reconnect. Coalesce bursty wakes.
        while True:
            self.signal.clear()
            await self.maintain_once(symbols)
            await asyncio.sleep(10)
            try:
                await asyncio.wait_for(self.signal.wait(), 50)
            except TimeoutError:
                pass

    def start(self, symbols):
        self.task = asyncio.create_task(self.maintain(symbols))

    async def close(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
