"""Project a complete offline IEX backfill into a fresh public archive directory."""
import argparse
import datetime as dt
import importlib.util
from itertools import groupby
import json
import os
from pathlib import Path
import stat
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("export_stock_feed", ROOT / "scripts/export-stock-feed.py")
feed = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(feed)
SYMBOLS, check = feed.SYMBOLS, feed.check
HISTORY = ROOT / ".runtime/paging/candidate"
FIRST, LAST = "2021-12-01", "2026-12-18"
# These tickers previously identified unrelated securities. Apply the current
# listing's first New York trading date to both native daily and 5-minute bars.
# https://www.nasdaq.com/newsroom/spacex-ipo-rocket-company-launches-historic-ipo
# https://www.roundhillinvestments.com/etf/ram/
LISTED_FROM = {"SPCX": "2026-06-12", "RAM": "2026-06-24"}
DAY = dt.timedelta(days=1)
HISTORY_PAGE_COUNTS = (3, 12)


def periods():
    for year in range(2021, 2027):
        yield "1Day", f"{year}-01-01", min(f"{year}-12-31", LAST)
    start = dt.date.fromisoformat(FIRST)
    while str(start) <= LAST:
        following = (start + 32 * DAY).replace(day=1)
        yield "5Min", str(start), min(str(following - DAY), LAST)
        start = following


PERIODS = {f"{frame}-{start}.json": (frame, start, end) for frame, start, end in periods()}


def snapshot(directory, expected):
    """Require the entire collection before staging, and detect concurrent replacements."""
    check(not directory.is_symlink() and {p.name for p in directory.iterdir()} == expected)
    result = {}
    for name in expected:
        info = (directory / name).lstat()
        check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= 32 * 1024**2)
        result[name] = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    return result


def read(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "r", encoding="utf8") as source:
        return json.load(source, object_pairs_hook=feed.unique)


def calendar(path):
    records = read(path)
    check(type(records) is list and len(records) > 1450)
    sessions = {}
    previous = ""
    for row in records:
        check(type(row) is dict and row.keys() <= {
            "date", "open", "close", "session_open", "session_close", "settlement_date"})
        day = feed.date(row["date"])
        check(previous < day <= LAST and day >= "2021-01-01" and dt.date.fromisoformat(day).weekday() < 5)
        check(row["open"] == "09:30" and row["close"] in ("13:00", "16:00"))
        sessions[day] = 210 if row["close"] == "13:00" else 390
        previous = day
    check(next(iter(sessions)).startswith("2021-01-") and previous == LAST)
    return sessions


def history_snapshot(directory):
    """Pin one complete layout for both the exclusion scan and the final recheck."""
    check(not directory.is_symlink())
    names = {p.name for p in directory.iterdir()}
    for count in HISTORY_PAGE_COUNTS:
        pages = ("", *(f".w{n}" for n in range(1, count + 1)))
        if names == {f"{symbol}{suffix}.json" for symbol in SYMBOLS for suffix in pages}:
            return snapshot(directory, names), pages
    raise ValueError("incomplete or unexpected history file set")


def exclusions(directory, now, pages):
    """Only the per-symbol suppression dates cross over from the live history feed."""
    blocked = {s: set() for s in SYMBOLS}
    generations = set()
    for symbol, dates in blocked.items():
        for number, suffix in enumerate(pages):
            doc = read(directory / f"{symbol}{suffix}.json")
            check(type(doc) is dict and type(doc["version"]) is int and doc["version"] == 1
                  and doc["symbol"] == symbol)
            generated = feed.stamp(doc["generatedAt"])
            check(generated <= now)
            generations.add(doc["generatedAt"])
            fields = {"version", "symbol", "generatedAt", "affectedAt"}
            if number:
                check(doc.keys() <= fields | {"page", "baseDate", "window"}
                      and type(doc["page"]) is int and doc["page"] == number)
                if doc["baseDate"] is not None:
                    feed.date(doc["baseDate"])
                windows = (doc["window"],)
            else:
                check(doc.keys() <= fields | {"windows", "withdrawnAt"} and not doc.get("withdrawnAt"))
                check(type(doc["windows"]) is dict and doc["windows"].keys() == {"1W", "1Y", "5Y", "ALL"})
                windows = doc["windows"].values()
            affected = doc.get("affectedAt", {})
            check(type(affected) is dict)
            for day, cutoff in affected.items():
                check(feed.stamp(cutoff) <= generated)
                dates.add(feed.date(day))
            for window in windows:
                if window is None:
                    continue
                feed.identity(window, symbol)
                check(not window.get("displayMaskAll"))
                for key in ("historyAffectedTradingDates", "historyPendingTradingDates", "displayMaskedDays"):
                    values = window.get(key, [])
                    check(type(values) is list)
                    dates.update(feed.date(day) for day in values)
    check(len(generations) == 1)
    return blocked


def bars(path, sessions, blocked, now):
    frame, start, end = PERIODS[path.name]
    batch = read(path)
    check(type(batch) is dict and batch.keys() == {
        "start", "end", "asOf", "feed", "timeframe", "adjustment", "rows"})
    check((batch["timeframe"], batch["start"], batch["end"]) == (frame, start, end)
          and batch["feed"] == "iex" and batch["adjustment"] == "raw")
    seen = feed.stamp(batch["asOf"])
    last = max(day for day in sessions if start <= day <= end)
    close = dt.datetime.fromisoformat(last + "T09:30").replace(tzinfo=feed.NY)
    check(close + dt.timedelta(minutes=sessions[last]) <= seen <= now)
    rows = batch["rows"]
    check(type(rows) is dict and rows.keys() == set(SYMBOLS) and any(rows.values()))
    daily = frame == "1Day"
    for symbol, series in rows.items():
        check(type(series) is list)
        first = LISTED_FROM.get(symbol, FIRST)
        previous = None
        for bar in series:
            check(type(bar) is list and len(bar) == 6)
            time, o, h, low, c, v = bar
            instant = feed.stamp(time)
            # The collector partitions requests on UTC date boundaries.
            check(start <= time[:10] <= end and instant <= seen and (previous is None or previous < instant))
            previous = instant
            for price in (o, h, low, c):
                feed.price(price)
            check(low <= min(o, c) <= max(o, c) <= h and type(v) is int and 0 <= v < 2**53)
            local = instant.astimezone(feed.NY)
            day = local.date().isoformat()
            if daily:
                check(local.time() == dt.time.min and day in sessions)
                key = day
            else:
                check(local.minute % 5 == local.second == local.microsecond == 0)
                key = local.hour * 60 + local.minute - 570
                if key < 0 or key + 5 > sessions.get(day, 0):
                    continue
            if first <= day <= LAST and day not in blocked[symbol]:
                yield symbol, day, [key, o, h, low, c, v]


def quarter(name):
    frame, start, _ = PERIODS[name]
    if frame == "5Min":
        return f"{start[:4]}-{1 + (int(start[5:7]) - 1) // 3 * 3:02d}"
    return None


def project(raw, stage, sessions, blocked, now):
    as_of = now.isoformat(timespec="microseconds").replace("+00:00", "Z")
    headers = {s: dict(version=1, symbol=s, feed="iex", adjustment="raw", asOf=as_of) for s in SYMBOLS}
    daily = {s: [] for s in SYMBOLS}
    quarters = {s: [] for s in SYMBOLS}
    # Input periods are disjoint and chronological. Retain at most one intraday quarter.
    for key, names in groupby(PERIODS, quarter):
        days = {s: {} for s in SYMBOLS}
        for name in names:
            for symbol, day, row in bars(raw / name, sessions, blocked, now):
                if key is None:
                    daily[symbol].append(row)
                else:
                    days[symbol].setdefault(day, []).append(row)
        for symbol, records in days.items():
            if records:
                quarters[symbol].append(key)
                feed.save(stage / f"{symbol}.{key}.json",
                          dict(headers[symbol], quarter=key, days=list(records.items())))
    for symbol, header in headers.items():
        feed.save(stage / f"{symbol}.json", dict(header, first=FIRST, last=LAST,
                  daily=daily[symbol], quarters=quarters[symbol][::-1]))
    return dict(asOf=as_of, symbols=len(headers), quarters=sum(map(len, quarters.values())))


def export(raw, output, history=HISTORY):
    check(not output.is_symlink() and (not output.exists() or not any(output.iterdir())))
    inputs = snapshot(raw, {"days.json", *PERIODS})
    prior, pages = history_snapshot(history)
    now = dt.datetime.now(dt.timezone.utc)
    sessions = calendar(raw / "days.json")
    blocked = exclusions(history, now, pages)
    with TemporaryDirectory(dir=output.parent, prefix=".archive-") as temporary:
        stage = Path(temporary)
        report = project(raw, stage, sessions, blocked, now)
        check(snapshot(raw, inputs.keys()) == inputs and snapshot(history, prior.keys()) == prior)
        os.replace(stage, output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--history", type=Path, default=HISTORY)
    args = parser.parse_args()
    try:
        report = export(args.raw, args.output, args.history)
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError, OSError):
        parser.exit(1, "Archive refused. Check complete raw and history batches and an empty destination.\n")
    print(json.dumps(report, separators=(",", ":")))


if __name__ == "__main__":
    main()
