"""Verified, contiguous seven-day IEX pages preceding the primary 1W window."""
import datetime as dt
import json
import re
import time

LEGACY_PAGES = (1, 2, 3)
PAGES = tuple(range(1, 13))
# One shared budget for all base dates, symbols and pagination tokens. The
# transport makes at most two HTTP attempts per logical request.
# A provider cursor can close before the requested 8,000 rows. Current
# 29-symbol responses use up to six pages for a single trading week.
MAX_REQUESTS = 90
MAX_SECONDS = 14 * 60
DAY = dt.timedelta(days=1)
INVALID = (KeyError, TypeError, ValueError, OverflowError, RecursionError)

# Public exchange exceptions from ui/stockResearch/usTradingDates.js. The
# staged Mac job has no UI files. A parity test checks the complete calendar.
FIRST, LAST = "2021-01-01", "2028-12-31"
CLOSED = frozenset("""
2021-01-01 2021-01-18 2021-02-15 2021-04-02 2021-05-31
2021-07-05 2021-09-06 2021-11-25 2021-12-24
2022-01-17 2022-02-21 2022-04-15 2022-05-30 2022-06-20
2022-07-04 2022-09-05 2022-11-24 2022-12-26
2023-01-02 2023-01-16 2023-02-20 2023-04-07 2023-05-29 2023-06-19
2023-07-04 2023-09-04 2023-11-23 2023-12-25
2024-01-01 2024-01-15 2024-02-19 2024-03-29 2024-05-27 2024-06-19
2024-07-04 2024-09-02 2024-11-28 2024-12-25
2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26
2025-06-19 2025-07-04 2025-09-01 2025-11-27 2025-12-25
2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19
2026-07-03 2026-09-07 2026-11-26 2026-12-25
2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18
2027-07-05 2027-09-06 2027-11-25 2027-12-24
2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19
2028-07-04 2028-09-04 2028-11-23 2028-12-25
""".split())
SHORT = frozenset("""
2021-11-26 2022-11-25 2023-07-03 2023-11-24 2024-07-03 2024-11-29 2024-12-24
2025-07-03 2025-11-28 2025-12-24 2026-11-27 2026-12-24 2027-11-26 2028-07-03 2028-11-24
""".split())


def listed(first, before):
    """Return the reviewed dates up to the next page, excluding its first day."""
    if not FIRST <= str(first) < str(before) <= LAST or before - first > 10 * DAY:
        raise ValueError("outside reviewed trading calendar")
    days = {}
    while first < before:
        if first.weekday() < 5 and str(first) not in CLOSED:
            days[first] = dt.time(13 if str(first) in SHORT else 16)
        first += DAY
    return days


def utc(instant):
    return instant.astimezone(dt.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def dates(history, get, base):
    """Use the provider's trading days, including actual early closures and holidays."""
    # Each page spans seven dates, with up to three additional closed dates
    # between its last trade and the following page's first calendar date.
    start = max(dt.date.fromisoformat(FIRST), base - (6 + 10 * len(PAGES)) * DAY)
    check = history.check
    check(FIRST <= str(base) <= LAST)
    rows = get("calendar", start=str(start), end=str(base))
    check(isinstance(rows, list) and 1 <= len(rows) <= (base - start).days + 1)
    calendar = {}
    for row in rows:
        check(isinstance(row, dict) and row["open"] in ("09:30", "09:30:00")
              and row["close"] in ("13:00", "16:00", "13:00:00", "16:00:00"))
        day = dt.date.fromisoformat(history.feed.date(row["date"]))
        check(start <= day <= base and day.weekday() < 5 and day not in calendar)
        opening = dt.datetime.combine(day, dt.time(9, 30), history.NY)
        close = dt.datetime.combine(day, dt.time.fromisoformat(row["close"]), history.NY)
        calendar[day] = (opening, close)
    check(base in calendar)
    boundary = base - 6 * DAY
    result = []
    for _ in PAGES:
        before = boundary
        last = max((day for day in calendar if day < boundary), default=None)
        if last is None or last - 6 * DAY < start:
            break
        boundary = last - 6 * DAY
        sessions = {day: calendar[day] for day in sorted(calendar) if boundary <= day <= last}
        check({d: c.time() for d, (_, c) in sessions.items()} == listed(boundary, before))
        result.append((dt.datetime.combine(boundary, dt.time(), history.NY), sessions))
    return result


def unblocked(history, record):
    """Check withdrawals before a local row error can discard a later notice."""
    history.check(isinstance(record, dict) and not record.get("displayMaskAll")
                  and not record.get("historyAffectedTradingDates") and not record.get("historyPendingTradingDates")
                  and not record.get("displayMaskedDays") and not record.get("error")
                  and not record.get("refreshError") and not record.get("invalidateQuote")
                  and record.get("status", "ok") in ("ok", "success", 200)
                  and record.get("code") in (None, 0, 200) and not record.get("denied"))


def direct(history, record):
    """Only raw /v2/stocks/bars responses can receive our local observation clock."""
    # The provider reports "t" (bar start), not an attestation timestamp.
    # A replay carrying its own observation or proof must never be re-signed.
    check = history.check
    clocks = ("asOf", "as_of", "observedAt", "receivedAt", "fetchedAt", "generatedAt",
              "fetchedThrough", "verifiedAt", "regularBarEvidence", "verifiedTimes")
    check(not any(key in record for key in clocks))
    flags = ("isCached", "isStale", "isPartial", "isDegraded", "isFallback", "isDelayed",
             "isExpired", "isIncomplete", "provisional", "inProgress", "displayUnverifiedCalendarWindow",
             "cached", "stale", "partial", "degraded", "fallback", "unavailable", "incomplete")
    check(all(record.get(key, False) is False for key in flags))
    check(record.get("coverageStatus", "provider") == "provider"
          and record.get("timeframe", "5Min") == "5Min" and history._notice_days(record) == set())


def fetch(history, get, symbols, start, end):
    """Do not attest any rows until the final provider cursor is consumed."""
    check = history.check
    rows = {s: [] for s in symbols}
    params = dict(symbols=",".join(symbols), feed="iex", timeframe="5Min", adjustment="raw",
                  start=utc(start), end=utc(end - dt.timedelta(seconds=1)), limit=8000, sort="asc")
    tokens = set()
    for _ in range(12):
        page = get("bars", **params)
        check(isinstance(page, dict) and "symbol" not in page and "S" not in page)
        history.feed.identity(page, symbols[0])
        unblocked(history, page)
        direct(history, page)
        data = page["bars"]
        if data is None:
            data = {}
        check(isinstance(data, dict) and data.keys() <= rows.keys())
        for symbol, batch in data.items():
            check(isinstance(batch, list) and len(batch) + len(rows[symbol]) <= 2016)
            # Process cross-page withdrawals before any symbol-local error
            # can discard a row, including on the oldest week's last cursor.
            for row in batch:
                unblocked(history, row)
            rows[symbol].extend(batch)
        cursor = page.get("next_page_token")
        if cursor is None:
            return rows
        check(isinstance(cursor, str) and 0 < len(cursor) <= 2048 and cursor not in tokens)
        tokens.add(cursor)
        params["page_token"] = cursor
    raise ValueError("incomplete IEX history")


def affected(main):
    days = set(main.get("affectedAt", {}))
    for window in main["windows"].values():
        if window:
            days.update(window["historyAffectedTradingDates"])
    return days


def project(history, main, start, sessions, rows, seen):
    """Project completed regular bars only. Missing intervals are never synthesized."""
    feed, check, symbol = history.feed, history.check, main["symbol"]
    last = max(sessions)
    end = sessions[last][1]
    bars = {}
    previous = None
    for row in rows:
        feed.identity(row, symbol)
        unblocked(history, row)
        direct(history, row)
        check(row.get("tradeUpdate") in (None, "corrected"))
        check(isinstance(row["t"], str) and re.fullmatch(r"[0-9-]{10}T[0-9:]{5}:00(?:[.]0{1,9})?Z", row["t"]))
        instant = feed.stamp(row["t"][:19] + "Z")
        check(start <= instant < end and instant.minute % 5 == 0 and (previous is None or instant >= previous))
        previous = instant
        local = instant.astimezone(history.NY)
        if local.date() not in sessions:
            # A regular-hours row on a missing calendar day contradicts the
            # calendar. Do not silently treat that day as a holiday.
            check(not dt.time(9, 30) <= local.time() < dt.time(16))
            continue
        opening, close = sessions[local.date()]
        if not opening <= instant < close:
            continue
        bar = dict(time=utc(instant), open=feed.price(row["o"]), high=feed.price(row["h"]),
                   low=feed.price(row["l"]), close=feed.price(row["c"]), volume=feed.integer(row["v"]))
        check(instant not in bars or bars[instant] == bar)
        bars[instant] = bar
    calendar = [dict(tradingDate=str(d), opensAt=utc(o), closesAt=utc(c)) for d, (o, c) in sessions.items()]
    expected = sum((c - o) // history.STEP for o, c in sessions.values())
    blocked = sorted(d for d in affected(main) if str(start.date()) <= d <= str(last))
    raw = dict(symbol=symbol, source="alpaca", feed="iex", adjustment="raw", range="1W",
               timeframe="5Min", sessionFilter="regular", tradingDate=str(last),
               requestedStart=utc(start), requestedEnd=utc(end), fetchedThrough=utc(end), asOf=seen,
               coverageStatus="provider", refreshError=None, isCached=False, isPartial=False,
               historyIntegrityPending=False, historyIntegrityAt=None, historyAffectedTradingDates=blocked,
               historyPendingTradingDates=[], sparse=len(bars) < expected, postCloseReconciled=False,
               regularCalendar=dict(timeZone=history.NY.key, sessions=calendar),
               regularBarEvidence=dict(asOf=seen, verifiedTimes=[b["time"] for b in bars.values()],
                                       conflictingTimes=[]), bars=list(bars.values()))
    return history.project(raw, symbol, "1W")


def bounded(get):
    """Keep an exhausted history job from blocking the primary publication."""
    deadline = time.monotonic() + MAX_SECONDS
    remaining = MAX_REQUESTS

    def request(kind, **params):
        nonlocal remaining
        if not remaining or time.monotonic() >= deadline:
            raise OSError("weekly history request budget exhausted")
        remaining -= 1
        return get(kind, **params)

    return request


def sample(history, source, mains, get, now):
    """Failures cannot prevent a primary update or revive an earlier page."""
    groups = {}
    for main in mains.values():
        week = main["windows"]["1W"]
        if week:
            groups.setdefault(week["tradingDate"], []).append(main["symbol"])
    windows = {}
    if not groups:
        return windows
    try:
        get = bounded(source.client() if get is None else get)
        for base, symbols in groups.items():
            weeks = dates(history, get, dt.date.fromisoformat(base))
            for number, (start, sessions) in zip(PAGES, weeks):
                if not symbols:
                    break
                data = fetch(history, get, symbols, start, sessions[max(sessions)][1])
                seen = utc(now())
                for symbol in symbols:
                    try:
                        window = project(history, mains[symbol + ".json"], start, sessions, data[symbol], seen)
                    except INVALID:
                        window = None
                    if window:
                        windows[symbol, number] = window
                # Without a verified previous boundary, never skip a page.
                symbols = [s for s in symbols if (s, number) in windows]
    except (source.Denied, *INVALID):
        return {}
    except OSError:
        pass
    return windows


def envelope(main, number, window):
    week = main["windows"]["1W"]
    return dict(version=1, symbol=main["symbol"], generatedAt=main["generatedAt"],
                baseDate=week["tradingDate"] if week else None, page=number, window=window)


def checked(history, main, number, payload, previous):
    """Re-project an untrusted blob and bind it to this symbol's primary generation."""
    check, stamp = history.check, history.stamp
    check(isinstance(payload, dict) and number in PAGES)
    window = payload.get("window")
    if window is not None:
        check(previous is not None)
        window = history.project(window, main["symbol"], "1W")
        check(window is not None and window["coverageStatus"] == "provider")
        sessions = window["regularCalendar"]["sessions"]
        close = sessions[-1]["closesAt"]
        check(close == window["requestedEnd"] == window["fetchedThrough"])
        check(stamp(close) <= stamp(window["asOf"]) <= stamp(main["generatedAt"]))
        boundary = stamp(previous["requestedStart"]).astimezone(history.NY).date()
        first = stamp(window["requestedStart"]).astimezone(history.NY).date()
        actual = {dt.date.fromisoformat(s["tradingDate"]): stamp(s["closesAt"]).astimezone(history.NY).time()
                  for s in sessions}
        check(actual == listed(first, boundary))
        expected = sum((stamp(s["closesAt"]) - stamp(s["opensAt"])) // history.STEP for s in sessions)
        check(window["sparse"] == (len(window["bars"]) < expected)
              and not window["postCloseReconciled"] and window["historyIntegrityAt"] is None)
        check(window["historyAffectedTradingDates"] == sorted(history._in_window(window, affected(main))))
    expected = envelope(main, number, window)
    opts = dict(sort_keys=True, allow_nan=False, separators=(",", ":"))
    encoded = json.dumps(expected, **opts)
    check(len(encoded.encode()) <= history.MAX_BYTES and encoded == json.dumps(payload, **opts))
    return expected
