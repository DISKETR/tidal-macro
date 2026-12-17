"""Durable private history. Coverage means provider page exhaustion, not every minute traded."""

import asyncio
import datetime as dt
from dataclasses import dataclass, replace
from .market import NY, RANGES, clock, instant, iso
from .providers import Upstream
from .history_store import HistoryStore

FETCH_TIMEOUT_SECONDS = 35
EMPTY_CORRECTION = "empty_correction_retained"
EMPTY_RETRY_SECONDS = 120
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

    def build(self, w, cal, state, error=None):
        cov = self.db.coverage(w)
        rows = self.db.bars(w.key, w.start, w.end)
        # If before a new open or moved into the next window, an earlier cache is never re-labelled as current.
        gap = (
            error == EMPTY_CORRECTION
            or not cov
            or cov["start_at"] > w.start
            or (cov["end_at"] < w.end and error is not None)
        )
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
            "coverageStatus": state,
            "refreshError": error,
            "fetchedThrough": min(cov["end_at"], w.end) if cov else None,
            "asOf": cov["refreshed_at"] if cov else None,
            "isCached": state != "provider",
            "isPartial": gap,
            "sparse": _sparse(w, rows, cal),
            "postCloseReconciled": bool(cov and cov["reconciled"]),
        }

    async def get(self, s, r, day=None, *, scheduled=False):
        now = self.now()
        cal = {}
        try:
            if r in ("1D", "1W"):
                cal = await self.calendar(now)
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
            return await self._get(w, now, cal, scheduled)

    async def _get(self, w, now, cal, scheduled):
        cov = self.db.coverage(w)
        st = self.db.status(w)
        closed_due = False
        if w.range == "1D":
            _, close = cal[dt.date.fromisoformat(w.trading_day)]
            closed_due = now >= close + dt.timedelta(minutes=20)
        fully_reconciled = closed_due and cov and cov["reconciled"]
        if fully_reconciled:
            return self.build(w, cal, "cached")
        full_correction = bool(closed_due)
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
                    return self.build(w, cal, "cached_on_error", st["error"])
                raise Upstream(
                    st["error"], 429 if st["error"] == "provider_rate_limit" else 503
                )
        if not full_correction and cov and cov["start_at"] <= w.start:
            age = now - instant(cov["refreshed_at"])
            ttl = 30 if w.range == "1D" else 300
            if age.total_seconds() < ttl:
                return self.build(w, cal, "cached")
        fetch_start = w.start
        if (
            not full_correction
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
            return self.build(w, cal, "cached_on_error", kind)
        return self.build(w, cal, "provider")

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
