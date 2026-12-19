"""Public projection of completed historical IEX bars. No upload or scheduling."""
import datetime as dt
import importlib.util
import json
from pathlib import Path


_spec = importlib.util.spec_from_file_location(
    "export_stock_feed", Path(__file__).resolve().with_name("export-stock-feed.py")
)
feed = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(feed)
SYMBOLS = feed.SYMBOLS
FRAMES = {"1W": "5Min", "1Y": "1Day", "5Y": "1Week", "ALL": "1Month"}
WINDOWS = tuple(FRAMES)
MAX_BYTES = 512 * 1024
NY, check, stamp = feed.NY, feed.check, feed.stamp
STEP = dt.timedelta(minutes=5)
BAD_DATA = (KeyError, TypeError, ValueError, OverflowError, RecursionError)


def read_window(symbol, range_id):
    """Preserve the loopback reader's None (retry) vs {} (denied/invalid) distinction."""
    check(symbol in SYMBOLS and range_id in WINDOWS)
    return feed.read_api(f"stocks/{symbol}/bars?range={range_id}")


def _metadata(raw, symbol, range_id):
    feed.identity(raw, symbol)
    check(range_id in WINDOWS and not raw.get("invalidateQuote") and not raw.get("error"))
    regular = range_id == "1W"
    out = {"symbol": symbol, **feed.BASE, "adjustment": "raw", "range": range_id,
           "timeframe": FRAMES[range_id], "sessionFilter": "regular" if regular else "provider_bar"}
    check(all(raw[key] == value for key, value in out.items()))
    check(raw["coverageStatus"] in ("provider", "cached") and raw["refreshError"] is None)
    check(raw["historyPendingTradingDates"] == [] and not raw.get("displayMaskedDays")
          and not raw.get("displayUnverifiedCalendarWindow") and not raw.get("displayMaskAll"))
    for key in ("isPartial", "isCached", "historyIntegrityPending", "postCloseReconciled", "sparse"):
        check(type(raw[key]) is bool)
        out[key] = raw[key]
    check(not out["isPartial"] and not out["historyIntegrityPending"])
    check(out["isCached"] == (raw["coverageStatus"] == "cached"))
    clocks = ("requestedStart", "requestedEnd", "fetchedThrough", "asOf")
    start, end, fetched, seen = (stamp(raw[key]) for key in clocks)
    check(start < fetched <= end and start < seen and max(seen, end) <= dt.datetime.now(dt.timezone.utc))
    first, last = start.astimezone(NY), end.astimezone(NY).date()
    check(first.time() == dt.time())
    if range_id == "ALL":
        check(first.date() == dt.date(2016, 1, 1))
    else:
        check((last - first.date()).days == {"1W": 6, "1Y": 366, "5Y": 1827}[range_id])
    check(raw["tradingDate"] == (str(last) if regular else None))
    if raw["historyIntegrityAt"] is not None:
        check(stamp(raw["historyIntegrityAt"]) <= seen)
    affected = raw["historyAffectedTradingDates"]
    check(isinstance(affected, list) and len(affected) <= 720)
    days = [feed.date(day) for day in affected]
    check(days == sorted(set(days)) and all(str(first.date()) <= d <= str(last) for d in days))
    out.update({key: raw[key] for key in clocks})
    out.update(tradingDate=raw["tradingDate"], coverageStatus=raw["coverageStatus"], refreshError=None,
               historyIntegrityAt=raw["historyIntegrityAt"], historyAffectedTradingDates=days,
               historyPendingTradingDates=[])
    return out, start, end, min(fetched, seen)


def _bars(raw, symbol, start, end):
    rows = raw["bars"]
    check(isinstance(rows, list) and 0 < len(rows) <= 720)
    bars = {}
    previous = None
    for row in rows:
        feed.identity(row, symbol)
        check(row.get("timeframe", raw["timeframe"]) == raw["timeframe"])
        check(not row.get("invalidateQuote") and row.get("tradeUpdate") in (None, "corrected"))
        check(row.get("provisional", False) is False and row.get("inProgress", False) is False)
        t = stamp(row["time"])
        check(start <= t < end and (previous is None or previous < t))
        check(not t.second and not t.microsecond)
        previous = t
        prices = {key: feed.price(row[key]) for key in ("open", "high", "low", "close")}
        check(prices["low"] <= min(prices["open"], prices["close"])
              <= max(prices["open"], prices["close"]) <= prices["high"])
        bars[t] = {"time": row["time"], **prices, "volume": feed.integer(row["volume"])}
    return bars


def _regular(raw, out, bars, start, end, through):
    calendar = raw["regularCalendar"]
    feed.identity(calendar, out["symbol"])
    sessions = calendar["sessions"]
    check(calendar["timeZone"] == NY.key and isinstance(sessions, list) and 1 <= len(sessions) <= 7)
    slots, clean = {}, []
    for session in sessions:
        feed.identity(session, out["symbol"])
        day = feed.date(session["tradingDate"])
        opening, close = stamp(session["opensAt"]), stamp(session["closesAt"])
        check(start <= opening < end and day == feed.ny_day(opening) == feed.ny_day(close))
        check(opening.astimezone(NY).time() == dt.time(9, 30)
              and close.astimezone(NY).time() in (dt.time(13), dt.time(16)))
        check(opening.astimezone(NY).weekday() < 5 and (not clean or clean[-1]["tradingDate"] < day))
        slots[day] = (opening, close)
        clean.append({key: session[key] for key in ("tradingDate", "opensAt", "closesAt")})
    check(clean[-1]["tradingDate"] == out["tradingDate"] and end <= close)
    out["regularCalendar"] = {"timeZone": NY.key, "sessions": clean}

    # A cache hit can outlive the private service's in-memory attestation.
    # Never infer proof from OHLCV or from the mere presence of a calendar.
    proof = raw["regularBarEvidence"]
    feed.identity(proof, out["symbol"])
    check(stamp(proof["asOf"]) == stamp(out["asOf"]))
    used, verified = set(), set()
    for key in ("verifiedTimes", "conflictingTimes"):
        values = proof[key]
        check(isinstance(values, list) and len(values) <= len(bars))
        previous = None
        for value in values:
            t = stamp(value)
            check(t in bars and t < through and t not in used and (previous is None or previous < t))
            used.add(t)
            if key == "verifiedTimes":
                verified.add(t)
            previous = t

    keep = []
    for t, row in bars.items():
        day = feed.ny_day(t)
        opening, close = slots[day]
        check(opening <= t < close and (t - opening) % STEP == dt.timedelta())
        if (t in verified and t + STEP <= min(close, through)
                and day not in out["historyAffectedTradingDates"]):
            keep.append(row)
    out["regularBarEvidence"] = {"asOf": proof["asOf"],
                                 "verifiedTimes": [row["time"] for row in keep],
                                 "conflictingTimes": []}
    if len(keep) < len(bars):
        out["sparse"] = True
    return keep


def _provider(raw, out, bars, through):
    # Boundaries are local calendar dates, including the 23/25 hour DST days.
    limit = through.astimezone(NY).date()
    affected = [dt.date.fromisoformat(d) for d in out["historyAffectedTradingDates"]]
    daily = out["range"] == "1Y"
    if daily:
        observations = raw["dailyObservedAfterNyDay"]
        check(isinstance(observations, dict) and len(observations) <= len(bars))
        out["dailyObservedAfterNyDay"] = {}
    keep = []
    for t, row in bars.items():
        local = t.astimezone(NY)
        check(local.time() == dt.time())
        day = local.date()
        if daily:
            until = day + dt.timedelta(days=1)
            observed = observations.get(row["time"])
            if observed is None:
                continue
            seen = stamp(observed)
            if seen > stamp(out["asOf"]) or seen.astimezone(NY).date() <= day:
                continue
        elif out["range"] == "5Y":
            check(day.weekday() == 0)
            until = day + dt.timedelta(days=7)
        else:
            check(day.day == 1)
            until = (day + dt.timedelta(days=31)).replace(day=1)
        if until > limit or any(day <= d < until for d in affected):
            continue
        if daily:
            out["dailyObservedAfterNyDay"][row["time"]] = observed
        keep.append(row)
    return keep


def project(raw, symbol, range_id):
    """Whitelist the response. Lack of a usable window is represented by null."""
    try:
        out, start, end, through = _metadata(raw, symbol, range_id)
        bars = _bars(raw, symbol, start, end)
        if range_id == "1W":
            out["bars"] = _regular(raw, out, bars, start, end, through)
        else:
            out["bars"] = _provider(raw, out, bars, through)
        return out if out["bars"] else None
    except BAD_DATA:
        return None


def _notice_days(raw):
    """A failed projection can still contain a valid withdrawal notice."""
    if raw.get("displayMaskAll"):
        return None
    days = set()
    for key in ("historyAffectedTradingDates", "historyPendingTradingDates", "displayMaskedDays"):
        values = raw.get(key, [])
        if not isinstance(values, list) or len(values) > 720:
            return None
        try:
            days.update(feed.date(day) for day in values)
        except BAD_DATA:
            return None
    errors = ("trade_canceled", "trade_incorrect", "invalidated_trade_repeated",
              "history_trade_reverification_pending", "history_original_minute_unverified",
              "empty_correction_retained")
    if not days and (raw.get("historyIntegrityPending") or raw.get("historyIntegrityAt") is not None
                     or raw.get("invalidateQuote") or raw.get("tradeUpdate") in ("canceled", "incorrect")
                     or raw.get("error") in errors or raw.get("refreshError") in errors):
        return None
    return days


def retryable(raw, symbol, range_id):
    """Only ignore a failed cache refresh. Never use its bars or advance evidence."""
    if raw is None:
        return True
    try:
        feed.identity(raw, symbol)
        temporary = (*feed.TRANSIENT, "history_timeout")
        if range_id == "1W" and raw.get("coverageStatus") == "stale_calendar" and raw.get("isPartial") is True:
            temporary += feed.CALENDAR_TRANSIENT
        elif raw.get("coverageStatus") != "cached_on_error":
            return False
        if (raw.get("refreshError") not in temporary
                or raw.get("error") is not None or _notice_days(raw) != set()):
            return False
        # On a timeout the service may have an incomplete cache, no calendar
        # or no row receipts. This is safe only for retaining a verified prior.
        expected = dict(symbol=symbol, range=range_id, **feed.BASE, timeframe=FRAMES[range_id],
                        adjustment="raw", sessionFilter="regular" if range_id == "1W" else "provider_bar")
        if not all(raw.get(k) == v for k, v in expected.items()):
            return False
        if (raw.get("tradeUpdate") or raw.get("displayUnverifiedCalendarWindow")
                or raw.get("unavailable") or raw.get("denied") or raw.get("invalidateQuote")
                or raw.get("historyIntegrityPending") is not False):
            return False
        proof = raw.get("regularBarEvidence", {})
        if not isinstance(proof, dict) or proof.get("conflictingTimes"):
            return False
        rows = raw.get("bars", [])
        check(isinstance(rows, list) and len(rows) <= 720)
        for row in rows:
            feed.identity(row, symbol)
            check(not row.get("error") and not row.get("refreshError") and not row.get("tradeUpdate")
                  and _notice_days(row) == set())
        return True
    except BAD_DATA:
        return False


def _in_window(window, days):
    first = feed.ny_day(stamp(window["requestedStart"]))
    last = feed.ny_day(stamp(window["requestedEnd"]))
    return {day for day in days if first <= day <= last}


def _redact(windows, symbol, days):
    """Project each calendar bucket together with its row-level evidence."""
    result = {key: windows.get(key) for key in WINDOWS}
    for key, window in result.items():
        if window is None:
            continue
        check(window["symbol"] == symbol and window["range"] == key)
        affected = sorted(_in_window(window, days))
        if affected != window["historyAffectedTradingDates"]:
            result[key] = project({**window, "historyAffectedTradingDates": affected}, symbol, key)
    return result


def _micros(value):
    return stamp(value).isoformat(timespec="microseconds").replace("+00:00", "Z")


def reconcile(windows, raw_windows, prior, generated, symbol):
    """Retain independent date cutoffs across partial and complete withdrawals."""
    check(symbol in SYMBOLS and prior.get("symbol", symbol) == symbol)
    clock = _micros(generated)
    before = prior.get("windows", {})
    cutoffs = dict(prior.get("affectedAt", {}))
    # Upgrade documents predating affectedAt once. Later unrelated publication
    # times must not move an existing date's re-verification threshold.
    for window in before.values():
        if window:
            check(window["symbol"] == symbol)
            for day in window["historyAffectedTradingDates"]:
                cutoffs.setdefault(day, _micros(prior.get("generatedAt", window["asOf"])))

    mask_all = False
    for key in WINDOWS:
        raw = raw_windows.get(key)
        if not isinstance(raw, dict) or raw.get("symbol", symbol) != symbol or raw.get("S", symbol) != symbol:
            continue
        notices = _notice_days(raw)
        if notices is None:
            mask_all = True
            # A global block can also identify specific dates. Retain those
            # cutoffs for row-level checks after the global block is lifted.
            notices = _notice_days({**raw, "displayMaskAll": False}) or ()
        # Only explicit notices in this round can advance a date clock.
        # A fallback to the prior snapshot must not count as a new event.
        for day in notices:
            cutoffs[day] = max(cutoffs.get(day, clock), clock)
    if mask_all:
        windows = dict.fromkeys(WINDOWS)

    held = set()
    for window in windows.values():
        if window:
            for day in window["historyAffectedTradingDates"]:
                cutoffs.setdefault(day, clock)
                held.add(day)
    check(len(cutoffs) <= 720)
    if cutoffs:
        today = stamp(clock).astimezone(NY).date()
        # A missing window cannot prove recovery. Ignore only dates that
        # cannot belong to its lookback, allowing for a long holiday weekend.
        for key in WINDOWS:
            window = windows.get(key)
            if window is None:
                start = (dt.date(2016, 1, 1) if key == "ALL" else
                         today - dt.timedelta(days={"1W": 10, "1Y": 366, "5Y": 1827}[key]))
                held.update(day for day in cutoffs if day >= str(start))
                continue
            # A snapshot ending before a known affected date does not resolve
            # it, even if the cache itself now carries a later asOf.
            last = feed.ny_day(stamp(window["requestedEnd"]))
            held.update(day for day in cutoffs if day > last)
            days = _in_window(window, cutoffs) - held
            if not days:
                continue
            old = before.get(key)
            if ((old and stamp(window["fetchedThrough"]) < stamp(old["fetchedThrough"]))
                    or project(raw_windows.get(key), symbol, key) != window):
                held.update(days)
                continue
            seen = stamp(window["asOf"])
            observations = {feed.ny_day(stamp(t)): stamp(proof)
                            for t, proof in window.get("dailyObservedAfterNyDay", {}).items()}
            for day in days:
                cutoff = stamp(cutoffs[day])
                # A later coverage timestamp is not evidence for an older
                # daily row, including when the entire 1Y window was absent.
                if seen <= cutoff or (key == "1Y" and observations.get(day, cutoff) <= cutoff):
                    held.add(day)
    return _redact(windows, symbol, held), {day: cutoffs[day] for day in sorted(held)}


def apply_notices(windows, raw_windows, prior_windows=None, prior_generated_at=None):
    """Compatibility wrapper for callers without a persisted date ledger."""
    prior = {"windows": prior_windows or {}}
    if prior_generated_at is not None:
        prior["generatedAt"] = prior_generated_at
    symbol = next((w["symbol"] for w in windows.values() if w), None)
    if symbol is None:
        return dict.fromkeys(WINDOWS)
    now = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    return reconcile(windows, raw_windows, prior, now, symbol)[0]


def checked(payload, symbol):
    """Verify a complete public document, including readback from an untrusted blob."""
    try:
        check(isinstance(payload, dict) and symbol in SYMBOLS and payload["symbol"] == symbol)
        check(type(payload["version"]) is int and payload["version"] == 1)
        generated = stamp(payload["generatedAt"])
        check(generated <= dt.datetime.now(dt.timezone.utc))
        windows = payload["windows"]
        check(isinstance(windows, dict) and set(windows) == set(WINDOWS))
        result = {"version": 1, "symbol": symbol, "generatedAt": payload["generatedAt"], "windows": {}}
        for key in WINDOWS:
            raw = windows[key]
            window = None
            if raw is not None:
                window = project(raw, symbol, key)
                check(window is not None and max(stamp(window[k]) for k in ("asOf", "requestedEnd")) <= generated)
            result["windows"][key] = window
        days = {day for w in result["windows"].values() if w for day in w["historyAffectedTradingDates"]}
        if "affectedAt" in payload:
            affected = payload["affectedAt"]
            check(isinstance(affected, dict) and 0 < len(affected) <= 720)
            for day, cutoff in affected.items():
                days.add(feed.date(day))
                check(_micros(cutoff) == cutoff and stamp(cutoff) <= generated)
            result["affectedAt"] = dict(affected)
        result["windows"] = _redact(result["windows"], symbol, days)
        if "withdrawnAt" in payload:
            withdrawn = payload["withdrawnAt"]
            empty = {key for key, window in windows.items() if window is None}
            check(isinstance(withdrawn, dict) and set(withdrawn) == empty)
            check(all(stamp(value) <= generated for value in withdrawn.values()))
            result["withdrawnAt"] = dict(withdrawn)
        # Re-projection must not silently trim untrusted input, even nested keys.
        options = dict(sort_keys=True, allow_nan=False, separators=(",", ":"))
        canonical = json.dumps(result, **options)
        check(len(canonical.encode()) <= MAX_BYTES and canonical == json.dumps(payload, **options))
        return result
    except BAD_DATA as error:
        raise ValueError("invalid public stock history") from error
