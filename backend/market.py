"""Strict conversion of UTC observations and provider-supplied US session windows."""

import datetime as dt
import math
import re
from zoneinfo import ZoneInfo

UTC = dt.timezone.utc
NY = ZoneInfo("America/New_York")
SYMBOL = re.compile(r"^[A-Z][A-Z0-9]{0,8}(?:[.-][A-Z0-9]{1,3})?$")
RANGES = {
    "1D": (0, "1Min"),
    "1W": (7, "5Min"),
    "1M": (31, "1Day"),
    "3M": (93, "1Day"),
    "6M": (186, "1Day"),
    "YTD": (0, "1Day"),
    "1Y": (366, "1Day"),
    "5Y": (1827, "1Week"),
    "ALL": (0, "1Month"),
}


def clock():
    return dt.datetime.now(UTC)


def iso(value):
    return (
        value.astimezone(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")
    )


def instant(value):
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        d = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        return d.astimezone(UTC) if d.tzinfo else None
    except (ValueError, OverflowError):
        return None


def observation_fault(observed, now):
    # A future event is not yet observed. Even within the 2s diagnostic skew
    # window it must not enter publication, persistence, or latest-value ordering.
    if observed is None:
        return "invalid_event_time"
    ahead = (observed - now).total_seconds()
    if ahead > 2:
        return "invalid_event_time"
    if ahead > 0:
        return "clock_skew_pending"
    return None


def number(n, *, positive=False):
    if (
        type(n) not in (int, float)
        or not math.isfinite(n)
        or n < 0
        or (positive and n == 0)
    ):
        return None
    return n


def sessions(rows):
    out = {}
    for r in rows:
        try:
            d = dt.date.fromisoformat(r["date"])
            op = dt.datetime.combine(d, dt.time.fromisoformat(r["open"]), NY)
            cl = dt.datetime.combine(d, dt.time.fromisoformat(r["close"]), NY)
            if op < cl:
                out[d] = (op, cl)
        except (KeyError, ValueError, TypeError):
            continue
    return out


# Independent attestation for the additive history DTO only. Do not replace
# sessions(), whose forgiving interpretation is used by legacy responses.
_CALENDAR_CLOCK = re.compile(r"[0-9]{2}:[0-9]{2}(?::00(?:\.0{1,6})?)?(?:Z|[+-][0-9]{2}:[0-9]{2})?")
_CALENDAR_DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def strict_regular_calendar(rows):
    """Return exact NY spans and identifiable unusable dates, or no proof."""
    if len(rows) > 128:
        return None  # not a normal ~23-day calendar reply
    checked, blocked = {}, set()

    def exact_time(day, value):
        if not isinstance(value, str) or len(value) > 22 or not _CALENDAR_CLOCK.fullmatch(value):
            return None
        try:
            raw = dt.time.fromisoformat(value)
            local = dt.datetime.combine(day, raw, tzinfo=None)
            zone = local.replace(tzinfo=NY)
            candidates = {zone.replace(fold=f).astimezone(UTC) for f in (0, 1)}
            candidates = {
                u for u in candidates
                if u.astimezone(NY).replace(tzinfo=None) == local
            }
            if len(candidates) != 1:
                return None  # nonexistent or ambiguous NY local time
            u = candidates.pop()
            if raw.tzinfo is not None and raw.utcoffset() != u.astimezone(NY).utcoffset():
                return None
            return u
        except (ValueError, OverflowError):
            return None

    for row in rows:
        d = row.get("date") if isinstance(row, dict) else None
        if not isinstance(d, str) or len(d) != 10 or not _CALENDAR_DAY.fullmatch(d):
            return None  # unlocatable invalid record could affect any requested day
        try:
            day = dt.date.fromisoformat(d)
        except ValueError:
            return None
        op, cl = (exact_time(day, row.get(k)) for k in ("open", "close"))
        if op is None or cl is None or op >= cl or day in checked and checked[day] != (op, cl):
            blocked.add(day)
        else:
            checked[day] = (op, cl)
    return checked, frozenset(blocked)


def session(t, cal):
    et = t.astimezone(NY)
    day = et.date()
    if day not in cal:
        return "unknown"  # no verified calendar for this event
    op, cl = cal[day]
    if op <= et < cl:
        return "regular"
    if dt.time(4) <= et.time() < op.time():
        return "pre"
    if cl.time() <= et.time() < dt.time(20):
        return "post"
    return "closed"


def calc(q):
    p = q["price"]
    b = q.get("previousClose")
    q["change"] = (p - b) if b and p is not None else None
    q["changePercent"] = (100 * (p - b) / b) if b and p is not None else None
    return q


def matches_symbol(row, symbol):
    """The parent key supplies the symbol only when no row field contradicts it."""
    return isinstance(row, dict) and all(
        field not in row or row[field] == symbol for field in ("S", "symbol")
    )


def iex_venue(row):
    """Legacy messages may omit a venue. Never erase a conflicting venue."""
    return isinstance(row, dict) and all(
        field not in row or row[field] == "V"
        for field in ("x", "tradeExchange", "venueCode")
    )


def quote(s, trade, baseline, daybar, cal, now):
    from .trade_integrity import update_fault, valid_trade_id

    if (
        not matches_symbol(trade, s)
        or not iex_venue(trade)
        or update_fault(trade)
        or ("i" in trade and not valid_trade_id(trade["i"]))
    ):
        return None
    t = instant(trade.get("t"))
    p = number(trade.get("p"), positive=True)
    if not t or p is None:
        return None
    day = t.astimezone(NY).date()
    if not matches_symbol(baseline, s):
        baseline = {}
    if not matches_symbol(daybar, s):
        daybar = {}
    prior = instant(baseline.get("t"))
    # Only attach a previous close from the preceding verified trading day.
    known = sorted(d for d in cal if d < day)
    prior_valid = (
        day in cal and prior and known and prior.astimezone(NY).date() == known[-1]
    )
    daily = instant(daybar.get("t"))
    current = daybar if daily and daily.astimezone(NY).date() == day else {}
    return calc(
        {
            "symbol": s,
            "source": "alpaca",
            "tradeId": trade.get("i"),
            **({"tradeExchange": "V", "venueCode": "V"} if "x" in trade else {}),
            "tradeUpdate": trade.get("u"),
            "feed": "iex",
            "currency": "USD",
            "price": p,
            "previousClose": number(baseline.get("c"), positive=True)
            if prior_valid
            else None,
            "baselineDate": str(known[-1]) if prior_valid else None,
            "tradingDate": day.isoformat(),
            "eventTime": iso(t),
            "receivedAt": iso(now),
            "session": session(t, cal),
            "delaySeconds": None,
            "isMock": False,
            "isStale": (now - t).total_seconds() > 120,
            "open": number(current.get("o"), positive=True),
            "high": number(current.get("h"), positive=True),
            "low": number(current.get("l"), positive=True),
            "volume": number(current.get("v")),
        }
    )


def bar(x):
    t = instant(x.get("t"))
    vals = [number(x.get(k), positive=True) for k in ("o", "h", "l", "c")]
    v = number(x.get("v"))
    if (
        not t
        or any(e is None for e in vals)
        or v is None
        or not (vals[2] <= min(vals[0], vals[3]) <= max(vals[0], vals[3]) <= vals[1])
    ):
        return None
    return dict(
        zip(("time", "open", "high", "low", "close", "volume"), [iso(t), *vals, v])
    )
