"""Private provider timestamps and a partial order at their stated resolution.

eventTime remains the UTC microsecond display clock. eventOrder is the optional
normalized source UTC timestamp plus the observed digit count. Old SQLite rows
have no such evidence; schema v4 adds nullable original time and correction evidence; it never
manufactures digits. The first-install v3 package is a separate reviewed build;
do not force an automated rollback to v3 if its schema check refuses v4.
"""

from dataclasses import dataclass
import datetime as dt
import re

RFC3339 = re.compile(
    r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?"
    r"(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
    re.ASCII,
)
ORIGIN = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)
SECOND = 10**9


@dataclass(frozen=True)
class ExecutionTime:
    seconds: dt.datetime
    fraction: int
    precision: int

    @property
    def display(self):
        return self.seconds.replace(microsecond=self.fraction // 1000)

    @property
    def lower(self):
        elapsed = self.seconds - ORIGIN
        return (elapsed.days * 86400 + elapsed.seconds) * SECOND + self.fraction

    @property
    def upper(self):
        return self.lower + 10 ** (9 - self.precision)

    def public(self):
        # Trailing padding is formatting, not evidence of additional digits.
        return {
            "utc": self.seconds.isoformat(timespec="seconds")[:-6]
            + f".{self.fraction:09d}Z",
            "precision": self.precision,
        }


def parse_execution(value):
    if not isinstance(value, str) or not (m := RFC3339.fullmatch(value)):
        return None
    second, frac, offset = m.groups()
    # This feed contract is explicit RFC3339 time. Treat unknown local-offset
    # spelling as unavailable evidence instead of claiming supplied precision.
    if offset == "-00:00":
        return None
    try:
        base = dt.datetime.fromisoformat(
            second + ("+00:00" if offset == "Z" else offset)
        )
        base = base.astimezone(dt.timezone.utc)
    except (ValueError, OverflowError):
        return None
    frac = frac or ""
    return ExecutionTime(base, int(frac.ljust(9, "0")), len(frac))


def event_window(coarse, source=None):
    nominal = parse_execution(coarse)
    exact = parse_execution(source)
    if nominal and exact and nominal.display == exact.display:
        return exact
    # Existing SQLite and legacy test records have no original source time.
    # Keep only their stated precision; never fill an unobserved tie-break.
    return nominal


def original_window(coarse, source):
    exact = parse_execution(source)
    nominal = parse_execution(coarse)
    return exact if nominal and exact and nominal.display == exact.display else None


def ordering(left, right):
    """-1/1 only for disjoint time windows; 0 means same or indeterminate."""
    if not left or not right:
        return 0
    if left.upper <= right.lower:
        return -1
    if right.upper <= left.lower:
        return 1
    return 0


def same_reported_time(left, right):
    return bool(
        left and right and left.lower == right.lower and left.upper == right.upper
    )


def more_precise(left, right):
    return bool(
        left
        and right
        and left.precision > right.precision
        and left.lower >= right.lower
        and left.upper <= right.upper
    )


def clock_lower(value):
    elapsed = value - ORIGIN
    return (
        elapsed.days * 86400 + elapsed.seconds
    ) * SECOND + elapsed.microseconds * 1000
