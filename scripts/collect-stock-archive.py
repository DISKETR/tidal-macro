"""Collect a fixed IEX backfill into a dedicated local directory. Rerun to fill missing periods."""
import argparse
import datetime as dt
import fcntl
import importlib.util
import json
import math
import os
from pathlib import Path
import secrets
import stat
import time


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    target = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(target)
    return target


archive = module("export-stock-archive")
weekly = module("weekly_history")
provider = module("publish-stock-extended")
feed, check = archive.feed, archive.check
SYMBOLS, PERIODS = archive.SYMBOLS, archive.PERIODS
FIRST, LAST = "2021-01-01", "2026-12-18"
# The 9,600-row limit is an upper bound. Even a 47,523-row month took
# 22 short pages, so leave room for busier months and require a final cursor.
LIMIT, MAX_PAGES = 9600, 45
MAX_BYTES = 32 * 1024**2
KEYS = ("t", "o", "h", "l", "c", "v")
GAP_DATE = "2025-03-10"


def now():
    return dt.datetime.now(dt.timezone.utc)


def throttled(get):
    """One sequential request per second. The shared client also caps retries per call."""
    ready = 0

    def read(kind, **params):
        nonlocal ready
        for attempt in range(3):
            wait = ready - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            ready = time.monotonic() + 1
            try:
                return get(kind, **params)
            except OSError:
                if attempt == 2:
                    raise
                ready = time.monotonic() + 3 * (attempt + 1)

    return read


def calendar(records):
    """Compare every session with the reviewed calendar before accepting any prices."""
    check(type(records) is list)
    projected = []
    first = dt.date.fromisoformat(FIRST)
    for offset in range((dt.date.fromisoformat(LAST) - first).days + 1):
        day = first + offset * weekly.DAY
        date = str(day)
        if day.weekday() >= 5 or date in weekly.CLOSED:
            continue
        check(len(projected) < len(records))
        record = records[len(projected)]
        short = date in weekly.SHORT
        item = dict(date=date, open="09:30", close="13:00" if short else "16:00")
        check(type(record) is dict)
        if "session_open" in record or "session_close" in record:
            item.update(session_open="0400", session_close="1700" if short else "2000")
        if "settlement_date" in record:
            settlement = feed.date(record["settlement_date"])
            check(date < settlement <= str(day + 7 * weekly.DAY))
            item.update(settlement_date=settlement)
        check(record == item)
        projected.append(item)
    check(len(projected) == len(records))
    return projected


def query(frame, start, end):
    return dict(symbols=",".join(SYMBOLS), feed="iex", timeframe=frame, adjustment="raw",
                start=start + "T00:00:00Z", end=end + "T23:59:59Z", limit=LIMIT, sort="asc")


def verify(batch, name, days, read=None, report=None):
    frame, start, end = PERIODS[name]
    check(type(batch) is dict and batch.keys() == {
        "start", "end", "asOf", "feed", "timeframe", "adjustment", "rows"})
    check((batch["timeframe"], batch["start"], batch["end"]) == (frame, start, end)
          and batch["feed"] == "iex" and batch["adjustment"] == "raw")
    seen = feed.stamp(batch["asOf"])
    check(seen <= now() and seen.astimezone(feed.NY).date() > dt.date.fromisoformat(end))
    rows = batch["rows"]
    check(type(rows) is dict and rows.keys() == set(SYMBOLS))
    # A single stock can lack trades or be pre-IPO. No whole exchange day
    # in a 29-stock response may silently disappear from the collection.
    missing = {d for d in days if start <= d <= end}
    for series in rows.values():
        check(type(series) is list)
        previous = None
        for entry in series:
            check(type(entry) is list and len(entry) == 6)
            stamp, o, h, low, c, v = entry
            instant = feed.stamp(stamp)
            check(start <= stamp[:10] <= end and instant <= seen and (previous is None or previous < instant))
            previous = instant
            for price in (o, h, low, c):
                feed.price(price)
            check(low <= min(o, c) <= max(o, c) <= h and type(v) is int and 0 <= v < 2**53)
            local = instant.astimezone(feed.NY)
            date = str(local.date())
            if frame == "1Day":
                check(local.time() == dt.time() and date in days)
            else:
                check(local.minute % 5 == local.second == local.microsecond == 0)
                if date not in days or not dt.time(9, 30) <= local.time() < days[date]:
                    continue
            missing.discard(date)
    if missing:
        # The daily feed traded on this date. Only accept a complete absence
        # in the March partition after two fresh, independent direct requests.
        check(name == "5Min-2025-03-01.json" and missing == {GAP_DATE} and callable(read))
        check(not any(row[0][:10] == GAP_DATE for series in rows.values() for row in series))
        for resolution in ("5Min", "1Min"):
            page = read("bars", **query(resolution, GAP_DATE, GAP_DATE))
            check(type(page) is dict and page == {"bars": {}, "next_page_token": None})
        if report is not None:
            report["verifiedGap"] = GAP_DATE


def period(read, name, days, report=None):
    frame, start, end = PERIODS[name]
    args = query(frame, start, end)
    series, cursors = {s: [] for s in SYMBOLS}, set()
    for _ in range(MAX_PAGES):
        page = read("bars", **args)
        check(type(page) is dict and page.keys() == {"bars", "next_page_token"})
        rows = page["bars"]
        check(type(rows) is dict and rows.keys() <= series.keys() and all(type(v) is list for v in rows.values()))
        check(0 < sum(map(len, rows.values())) <= LIMIT)
        for symbol, items in rows.items():
            for item in items:
                check(type(item) is dict and item.keys() <= {*KEYS, "n", "vw"})
                if "n" in item:
                    check(type(item["n"]) is int and 0 <= item["n"] < 2**53)
                if "vw" in item:
                    vw = item["vw"]
                    check(type(vw) in (int, float) and math.isfinite(vw) and vw >= 0)
                series[symbol].append([item[k] for k in KEYS])
        cursor = page["next_page_token"]
        if cursor is None:
            batch = dict(start=start, end=end, asOf=weekly.utc(now()), feed="iex", timeframe=frame,
                         adjustment="raw", rows=series)
            verify(batch, name, days, read, report)
            return batch
        check(type(cursor) is str and 0 < len(cursor) < 2048 and cursor not in cursors)
        cursors.add(cursor)
        args["page_token"] = cursor
    raise ValueError("incomplete archive pagination")


def info(fd, name):
    data = os.stat(name, dir_fd=fd, follow_symlinks=False)
    check(stat.S_ISREG(data.st_mode) and data.st_uid == os.getuid() and data.st_nlink == 1
          and not data.st_mode & 0o022 and 0 < data.st_size <= MAX_BYTES)
    return data.st_dev, data.st_ino, data.st_size, data.st_mtime_ns, data.st_ctime_ns


def load(fd, name):
    with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
        check(len(raw) <= MAX_BYTES)
        return json.loads(raw.decode("ascii"), object_pairs_hook=feed.unique)


def save(fd, name, payload):
    """Commit only a complete partition. link() atomically refuses even a racing destination."""
    raw = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode("ascii")
    check(len(raw) <= MAX_BYTES)
    temporary = ".collect-" + secrets.token_hex(16)
    writer = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    try:
        with os.fdopen(writer, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
    finally:
        os.unlink(temporary, dir_fd=fd)
    return info(fd, name)


def collect(directory, get=None, verify_only=False):
    check(len(set(SYMBOLS)) == len(SYMBOLS) == 29 and SYMBOLS == provider.SYMBOLS)
    check((archive.FIRST, archive.LAST, len(PERIODS)) == ("2021-12-01", LAST, 67))
    check(str(now().astimezone(feed.NY).date()) > LAST)
    directory = Path(directory).absolute()
    check(directory.resolve() == directory)
    if not verify_only:
        directory.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        folder = os.fstat(fd)
        check(folder.st_uid == os.getuid() and not folder.st_mode & 0o022)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        names = set(os.listdir(fd))
        expected = {"days.json", *PERIODS}
        check(names <= expected and (not names or "days.json" in names))
        check(not verify_only or names == expected)
        files = {name: info(fd, name) for name in names}

        def request(kind, **params):
            nonlocal get
            if get is None:
                get = provider.client()
            return get(kind, **params)

        read = throttled(request)
        report = {}
        if names:
            sessions = calendar(load(fd, "days.json"))
        else:
            sessions = calendar(read("calendar", start=FIRST, end=LAST))
            files["days.json"] = save(fd, "days.json", sessions)
        days = {s["date"]: dt.time.fromisoformat(s["close"]) for s in sessions}
        for name in PERIODS:
            if name in files:
                verify(load(fd, name), name, days, read, report)
        for name in PERIODS:
            if name not in files:
                files[name] = save(fd, name, period(read, name, days, report))
        check(set(os.listdir(fd)) == expected and os.path.samestat(directory.lstat(), folder))
        check(files == {name: info(fd, name) for name in expected})
        return dict(files=len(files), collected=len(files)-len(names), reused=len(names), **report)
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--verify-only", action="store_true",
                        help="require a complete batch and recheck any known gap online without writing files")
    args = parser.parse_args()
    try:
        result = collect(args.directory, verify_only=args.verify_only)
    except (provider.Denied, KeyError, IndexError, TypeError, ValueError, OSError, OverflowError, RecursionError):
        parser.exit(1, "Archive collection stopped. Check provider access, data completeness and directory.\n")
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()
