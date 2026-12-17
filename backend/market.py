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


def trade_observation_fault(coarse, source, now):
    from .trade_time import clock_lower, original_window

    observed = instant(coarse)
    fault = observation_fault(observed, now)
    if fault:
        return fault
    exact = original_window(coarse, source)
    if exact and exact.lower > clock_lower(now):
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


def quote(s, trade, baseline, daybar, cal, now):
    from .trade_integrity import update_fault, valid_trade_id
    from .trade_time import parse_execution

    if update_fault(trade) or ("i" in trade and not valid_trade_id(trade["i"])):
        return None
    source_at = trade.get("t")
    event = parse_execution(source_at)
    p = number(trade.get("p"), positive=True)
    if not event or p is None:
        return None
    t = event.display
    day = t.astimezone(NY).date()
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
            "tradeExchange": trade.get("x"),
            "tradeUpdate": trade.get("u"),
            "feed": "iex",
            "currency": "USD",
            "venueCode": trade.get("x") if trade.get("x") == "V" else None,
            "price": p,
            "previousClose": number(baseline.get("c"), positive=True)
            if prior_valid
            else None,
            "baselineDate": str(known[-1]) if prior_valid else None,
            "tradingDate": day.isoformat(),
            "eventTime": iso(t),
            "sourceEventAt": source_at,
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
