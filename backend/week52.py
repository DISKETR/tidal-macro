"""Validate the four private Finnhub metric fields; never relay the raw record."""

import datetime as dt
import math

from .market import NY, iso

FRESH_SECONDS = 900
STALE_SECONDS = 6 * 60 * 60


def read_metric(symbol, raw, queried):
    if not isinstance(raw, dict) or raw.get("symbol") != symbol:
        return None, "metric_symbol_unverified"
    fields = raw.get("metric")
    if not isinstance(fields, dict):
        return None, "metric_incomplete"
    today = queried.astimezone(NY).date()

    def amount(key):
        value = fields.get(key)
        # Booleans/string decimals aren't documented numeric observations.
        if type(value) not in (int, float):
            return None
        try:
            return value if math.isfinite(value) and 0 < value <= 2**53 - 1 else None
        except OverflowError:
            return None

    def date_for(key):
        value = fields.get(key)
        if not isinstance(value, str) or len(value) != 10:
            return None
        try:
            d = dt.date.fromisoformat(value)
        except ValueError:
            return None
        # The feed doesn't report an as-of date. Allow up to a week of lag
        # beyond 52 weeks for input screening, not as a coverage statement.
        valid = d.isoformat() == value and today - dt.timedelta(days=371) <= d <= today
        return value if valid else None

    high, low = amount("52WeekHigh"), amount("52WeekLow")
    high_on, low_on = date_for("52WeekHighDate"), date_for("52WeekLowDate")
    if high is None or low is None or high < low or high_on is None or low_on is None:
        return None, "metric_incomplete"
    return {
        "symbol": symbol,
        "source": "finnhub",
        "denomination": "source_unit_unverified",
        "high": high,
        "highDate": high_on,
        "low": low,
        "lowDate": low_on,
        "queriedAt": iso(queried),
    }, None
