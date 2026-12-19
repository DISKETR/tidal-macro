"""Offline projection of one US trading date. No transport or credentials."""
import datetime as dt
import math
import re
from zoneinfo import ZoneInfo


NY = ZoneInfo("America/New_York")
UTC = dt.timezone.utc
MINUTE = dt.timedelta(minutes=1)
DELAY = 16 * MINUTE
PHASES = ("overnight", "pre", "regular", "post")
BOUNDARIES = ("nightStart", "preStart", "open", "close", "end")
PLAN_FIELDS = {"generatedAt", "tradeDate", "previousDate", "through", *BOUNDARIES}
FIELDS = PLAN_FIELDS | {"version", "symbol", "previousClose", "reference", "sessions"}
BAR_FIELDS = {"time", "open", "high", "low", "close", "volume"}
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
TIMESTAMP = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,9}))?Z")
BAD = (ValueError, TypeError, KeyError, OverflowError)


def _check(condition):
    if not condition:
        raise ValueError("invalid US market session data")


def _date(value):
    _check(type(value) is str and DATE.fullmatch(value))
    date = dt.date.fromisoformat(value)
    _check(date.weekday() < 5)
    return date


def _iso(value):
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _time(value, *, provider=False):
    # Preserve sub-millisecond precision until the event is admitted. The
    # public wire format has exactly three fractional digits, Alpaca up to nine.
    match = TIMESTAMP.fullmatch(value) if type(value) is str else None
    _check(match and (provider or len(match[2] or "") == 3))
    second = dt.datetime.fromisoformat(match[1]).replace(tzinfo=UTC)
    ns = int((match[2] or "").ljust(9, "0"))
    return second + dt.timedelta(microseconds=ns // 1000), ns % 1000


def _public_time(value):
    return _time(value)[0]


def _layout(day, previous, generated, short):
    def eastern(date, hour, minute=0):
        return dt.datetime.combine(date, dt.time(hour, minute), NY).astimezone(UTC)

    night = eastern(day - dt.timedelta(days=1), 20)
    _check(previous < day and generated >= night)
    end = eastern(day, 17 if short else 20)
    floor = (generated - DELAY).replace(second=0, microsecond=0)
    return dict(generatedAt=_iso(generated), tradeDate=str(day), previousDate=str(previous),
                nightStart=_iso(night), preStart=_iso(eastern(day, 4)), open=_iso(eastern(day, 9, 30)),
                close=_iso(eastern(day, 13 if short else 16)), end=_iso(end),
                through=_iso(max(night, min(end, floor))))


def plan(calendar, now):
    """Choose the latest exchange date whose preceding 20:00 NY has arrived."""
    try:
        _check(type(calendar) is list and isinstance(now, dt.datetime) and now.utcoffset() is not None)
        local = now.astimezone(NY)
        limit = local.date() + dt.timedelta(days=int(local.hour >= 20))
        days = {}
        for row in calendar:
            _check(type(row) is dict)
            day = _date(row["date"])
            _check(row["open"] in ("09:30", "09:30:00"))
            _check(row["close"] in ("13:00", "13:00:00", "16:00", "16:00:00"))
            short = row["close"].startswith("13:")
            _check(day not in days or days[day] == short)
            days[day] = short
        eligible = sorted(day for day in days if day <= limit)
        _check(len(eligible) >= 2)
        previous, day = eligible[-2:]
        return _layout(day, previous, now.astimezone(UTC), days[day])
    except BAD as error:
        raise ValueError("no verified US trading calendar") from error


def _bounds(layout):
    _check(type(layout) is dict and layout.keys() == PLAN_FIELDS)
    day, previous = _date(layout["tradeDate"]), _date(layout["previousDate"])
    generated = _public_time(layout["generatedAt"])
    short = _public_time(layout["close"]).astimezone(NY).hour == 13
    _check(layout == _layout(day, previous, generated, short))
    points = [_public_time(layout[k]) for k in BOUNDARIES]
    return dict(zip(PHASES, zip(points, points[1:])))


def _price(value):
    _check(type(value) in (int, float) and math.isfinite(value) and value > 0)
    return value


def _prices(o, h, l, c):
    _check(_price(l) <= min(_price(o), _price(c)) <= max(o, c) <= _price(h))


def _volume(value):
    _check(type(value) in (int, float) and 0 <= value <= 2**53 - 1 and int(value) == value)
    return int(value)


def _identity(row, symbol, feed):
    _check(type(row) is dict)
    expected = {"symbol": symbol, "S": symbol, "feed": feed, "source": "alpaca",
                "currency": "USD", "adjustment": "raw"}
    _check(all(row.get(k, v) == v for k, v in expected.items()))
    _check(row.get("isMock", False) is False and not row.get("invalidateQuote")
           and row.get("error") is None and row.get("tradeUpdate") in (None, "corrected"))


def _reference(raw, symbol, night, generated):
    if raw is None:
        return None
    try:
        _identity(raw, symbol, "overnight")
        t, residual = _time(raw["t"], provider=True)
        _check(night[0] <= t < night[1] and (t, residual) <= (generated, 0))
        bid, ask = _price(raw["bp"]), _price(raw["ap"])
        _check(bid <= ask)
        return {"time": _iso(t), "bid": bid, "ask": ask}
    except BAD:
        return None


def _bars(rows, symbol, feed, bounds, through):
    phases = PHASES[:1] if feed == "boats" else PHASES[1:]
    unavailable = dict.fromkeys(phases)
    if type(rows) is not list:
        return unavailable
    slots = {phase: {} for phase in phases}
    for row in rows:
        try:
            _check(type(row) is dict)
            t, residual = _time(row["t"], provider=True)
        except BAD:
            # An unplaceable corrupt row cannot be assigned to just one phase.
            return unavailable
        phase = next((p for p in phases if bounds[p][0] <= t < bounds[p][1]), None)
        if phase is None or t >= through or slots[phase] is None:
            continue
        try:
            _check(not (t.second or t.microsecond or residual) and t + MINUTE <= through)
            _identity(row, symbol, feed)
            _check(row.get("timeframe", "1Min") == "1Min" and row.get("session", phase) == phase
                   and row.get("provisional", False) is False and row.get("inProgress", False) is False)
            _prices(row["o"], row["h"], row["l"], row["c"])
            bar = dict(time=_iso(t), open=row["o"], high=row["h"], low=row["l"],
                       close=row["c"], volume=_volume(row["v"]))
            _check(t not in slots[phase] or slots[phase][t] == bar)
            slots[phase][t] = bar
        except BAD:
            slots[phase] = None
    return {phase: None if values is None else [values[t] for t in sorted(values)]
            for phase, values in slots.items()}


def build(symbol, plan, previous_close, quote, boats, sip):
    """Map raw Alpaca latestQuote and minute rows. None and an empty list differ."""
    try:
        bounds = _bounds(plan)
        generated = _public_time(plan["generatedAt"])
        through = _public_time(plan["through"])
    except BAD as error:
        raise ValueError("invalid US session plan") from error
    try:
        previous_close = _price(previous_close)
    except BAD:
        previous_close = None
    sessions = _bars(boats, symbol, "boats", bounds, through)
    sessions.update(_bars(sip, symbol, "sip", bounds, through))
    return checked({"version": 1, "symbol": symbol, **plan, "previousClose": previous_close,
                    "reference": _reference(quote, symbol, bounds["overnight"], generated),
                    "sessions": sessions}, symbol)


def checked(payload, symbol):
    """Reject invalid or expanded public documents without sanitizing them."""
    try:
        _check(type(payload) is dict and payload.keys() == FIELDS)
        _check(type(symbol) is str and re.fullmatch(r"[A-Z]{1,9}", symbol)
               and payload["symbol"] == symbol)
        _check(type(payload["version"]) is int and payload["version"] == 1)
        bounds = _bounds({k: payload[k] for k in PLAN_FIELDS})
        through = _public_time(payload["through"])
        if payload["previousClose"] is not None:
            _price(payload["previousClose"])
        ref = payload["reference"]
        if ref is not None:
            _check(type(ref) is dict and ref.keys() == {"time", "bid", "ask"})
            t = _public_time(ref["time"])
            start, end = bounds["overnight"]
            _check(start <= t < end and t <= _public_time(payload["generatedAt"]))
            _check(_price(ref["bid"]) <= _price(ref["ask"]))
        sessions = payload["sessions"]
        _check(type(sessions) is dict and sessions.keys() == set(PHASES))
        total = 0
        for key, (start, end) in bounds.items():
            rows = sessions[key]
            if rows is None:
                continue
            _check(type(rows) is list and len(rows) <= (end - start) // MINUTE)
            earliest = start
            for row in rows:
                _check(type(row) is dict and row.keys() == BAR_FIELDS)
                t = _public_time(row["time"])
                _check(not (t.second or t.microsecond) and earliest <= t and t + MINUTE <= min(end, through))
                _prices(row["open"], row["high"], row["low"], row["close"])
                _check(type(row["volume"]) is int)
                total += _volume(row["volume"])
                _check(total <= 2**53 - 1)
                earliest = t + MINUTE
        return payload
    except BAD as error:
        raise ValueError("invalid public US sessions") from error
