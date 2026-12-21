"""Collect delayed public five-minute bars and export a checked, offline session archive."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
import threading
import time


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


publisher = load("publish-stock-extended")
archive = load("export-stock-archive")
calendar = load("weekly_history")
feed, check, SYMBOLS = publisher.feed, publisher.check, publisher.SYMBOLS
FIRST = archive.FIRST
BOATS = "2024-09-16"
# Bound reused tickers to the current instruments. Other recent listings use
# the first reviewed daily record in the public IEX five-year archive.
LISTED = {**archive.LISTED_FROM, "ANT": "2026-11-19", "CRCL": "2025-06-05",
          "CRWV": "2025-03-28", "FRVO": "2026-05-13", "SKHY": "2026-07-10",
          "SNDK": "2025-02-13", "TEM": "2024-06-14"}
HEADER = dict(version=1, source="alpaca", adjustment="raw", currency="USD", timeframe="5Min")
DAY = dt.timedelta(days=1)
LIMIT = 9500
KEYS = tuple("tohlcv")


def listed(day):
    return day.weekday() < 5 and str(day) not in calendar.CLOSED


def check_cutoff(last, now):
    day = dt.date.fromisoformat(last)
    check(str(day) == last and archive.LAST <= last <= calendar.LAST and listed(day))
    close = dt.datetime.combine(day, dt.time(17 if last in calendar.SHORT else 20), feed.NY)
    check(now >= close + dt.timedelta(minutes=16))


def months(last):
    start = dt.date.fromisoformat(FIRST)
    while str(start) <= last:
        following = (start + 32 * DAY).replace(day=1)
        yield str(start), min(last, str(following - DAY))
        start = following


def sources(start):
    return ("sip", "boats") if start[:7] >= BOATS[:7] else ("sip",)


def query(source, start, end):
    # UTC midnight includes the prior evening's 20:00 ET in summer.
    # The extra winter hour is filtered by local exchange date on export.
    after = dt.date.fromisoformat(end) + DAY
    return dict(symbols=",".join(SYMBOLS), feed=source, timeframe="5Min", adjustment="raw",
                start=start + "T00:00:00Z", end=str(after) + "T00:59:59Z", limit=LIMIT, sort="asc")


def collect(get, source, start, end):
    params = query(source, start, end)
    result = {s: [] for s in SYMBOLS}
    seen = set()
    for _ in range(120):
        page = get("bars", **params)
        check(type(page) is dict and page.keys() == {"bars", "next_page_token"})
        bars = page["bars"]
        check(type(bars) is dict and bars.keys() <= result.keys())
        count = 0
        for symbol, entries in bars.items():
            check(type(entries) is list)
            count += len(entries)
            for b in entries:
                check(type(b) is dict and set(KEYS) <= b.keys() <= {*KEYS, "n", "vw"})
                result[symbol].append([b[k] for k in KEYS])
        check(count <= LIMIT)
        token = page["next_page_token"]
        if token is None:
            return result
        check(type(token) is str and 0 < len(token) <= 2048 and token not in seen)
        seen.add(token)
        params["page_token"] = token
    raise ValueError("incomplete archive pagination")


def limited(get):
    lock, ready = threading.Lock(), 0
    stopped = threading.Event()

    def read(kind, **params):
        nonlocal ready
        for attempt in range(4):
            with lock:
                time.sleep(max(0, ready - time.monotonic()))
                check(not stopped.is_set())
                ready = time.monotonic() + .56
            try:
                return get(kind, **params)
            except publisher.Denied:
                stopped.set()
                raise
            except OSError:
                if attempt == 3:
                    raise
                time.sleep(6 * (attempt + 1))
    return read


def project(rows, source, start, end):
    check(source in sources(start))
    check(type(rows) is dict and rows.keys() == set(SYMBOLS))
    bounds = query(source, start, end)
    result = {s: {} for s in SYMBOLS}
    for symbol, entries in rows.items():
        check(type(entries) is list)
        prev = None
        for entry in entries:
            check(type(entry) is list and len(entry) == 6)
            t, o, h, low, c, v = entry
            instant = feed.stamp(t)
            check(bounds["start"] <= t <= bounds["end"] and (prev is None or instant > prev))
            prev = instant
            check(instant.second == instant.microsecond == instant.minute % 5 == 0)
            for price in (o, h, low, c):
                feed.price(price)
            check(low <= min(o, c) <= max(o, c) <= h and type(v) is int and 0 <= v < 2**53)
            local = instant.astimezone(feed.NY)
            date = local.date() + (DAY if local.hour >= 20 else dt.timedelta())
            day = str(date)
            offset = ((local.hour + 4) % 24) * 60 + local.minute
            if not (start <= day <= end and listed(date) and day >= LISTED.get(symbol, FIRST) and v):
                continue
            if source == "boats":
                if offset >= 480:
                    continue
                check(day >= BOATS)
            elif not 480 <= offset < (1260 if day in calendar.SHORT else 1440):
                continue
            result[symbol].setdefault(day, []).append([offset, o, h, low, c, v])
    return result


def encoded(data):
    return json.dumps(data, separators=(",", ":"), allow_nan=False).encode("ascii")


def cache_file(cache, source, start, end):
    return cache / f"{source}-{start}-{end}.json"


def save_cache(cache, source, start, end, rows):
    project(rows, source, start, end)
    part = dict(HEADER, feed=source, start=start, end=end, rows=rows)
    with NamedTemporaryFile(dir=cache, delete=False) as f:
        f.write(encoded(part))
    os.replace(f.name, cache_file(cache, source, start, end))


def fill(cache, last, get):
    cache.mkdir(parents=True, exist_ok=True)
    read = limited(get)

    def fetch(part):
        start, end, source = part
        path = cache_file(cache, source, start, end)
        if path.exists():
            return
        rows = collect(read, source, start, end)
        save_cache(cache, source, start, end, rows)
        print(path.name, sum(map(len, rows.values())), flush=True)

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(fetch, [(a, b, s) for a, b in reversed(list(months(last))) for s in sources(a)]))


def quarter(day):
    return day[:5] + f"{1 + (int(day[5:7]) - 1) // 3 * 3:02}"


def daily(day):
    rows = (day["overnight"] or []) + day["sip"]
    volume = feed.integer(sum(r[5] for r in rows))
    return [day["tradeDate"], rows[0][1], max(r[2] for r in rows), min(r[3] for r in rows),
            rows[-1][4], volume, int(bool(day["overnight"]))]


def batch(cache, start, end):
    by_source = {}
    for source in sources(start):
        path = cache_file(cache, source, start, end)
        check(not path.is_symlink() and path.is_file() and 0 < path.stat().st_size <= 32 * 1024**2)
        part = archive.read(path)
        check(type(part) is dict)
        rows = part.pop("rows", None)
        check(part == dict(HEADER, feed=source, start=start, end=end))
        by_source[source] = project(rows, source, start, end)
    result = {s: [] for s in SYMBOLS}
    date = dt.date.fromisoformat(start)
    while str(date) <= end:
        day = str(date)
        if listed(date):
            any_sip = any_night = False
            for s in SYMBOLS:
                sip = by_source["sip"][s].get(day, [])
                night = by_source["boats"][s].get(day, []) if day >= BOATS else None
                if sip or night:
                    result[s].append(dict(tradeDate=day, overnight=night, sip=sip))
                any_sip |= bool(sip)
                any_night |= bool(night)
            if not any_sip:
                raise ValueError("No SIP observations across all symbols on " + day)
            if day >= BOATS and not any_night:
                print("No BOATS observations across all symbols", day, flush=True)
        date += DAY
    return result


def store(stage, name, data, maximum):
    payload = encoded(data)
    check(len(payload) <= maximum)
    with (stage / (name + ".json")).open("xb") as file:
        file.write(payload)
    return hashlib.sha256(payload).hexdigest()


def write_quarter(stage, manifests, key, grouped):
    for symbol, days in grouped.items():
        if not days:
            continue
        data = dict(HEADER, symbol=symbol, quarter=key, days=days)
        digest = store(stage, symbol + "." + key, data, 2097152)
        manifest = manifests[symbol]
        manifest["quarters"].insert(0, [key, digest])
        manifest["daily"].extend(daily(day) for day in days)


def export(cache, destination, last):
    check(not destination.exists() and not destination.is_symlink())
    manifests = {s: dict(HEADER, symbol=s, last=last, daily=[], quarters=[]) for s in SYMBOLS}
    with TemporaryDirectory(dir=destination.parent) as folder:
        stage = Path(folder) / "public"
        stage.mkdir()
        grouped = {s: [] for s in SYMBOLS}
        for start, end in months(last):
            key = quarter(start)
            part = batch(cache, start, end)
            for symbol, days in part.items():
                grouped[symbol].extend(days)
            if end == last or int(end[5:7]) % 3 == 0:
                write_quarter(stage, manifests, key, grouped)
                grouped = {s: [] for s in SYMBOLS}
        for symbol, manifest in manifests.items():
            entries = manifest["daily"]
            check(entries and entries[0][0] == LISTED.get(symbol, FIRST) and entries[-1][0] == last)
            manifest["first"] = entries[0][0]
            manifest["overnightFrom"] = next((r[0] for r in entries if r[-1]), None)
            store(stage, symbol, manifest, 262144)
            print(symbol, len(entries), manifest["first"], manifest["overnightFrom"], last)
        stage.rename(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Private local cache, keyed by source and date range")
    parser.add_argument("destination", type=Path, help="New directory for the public projection")
    parser.add_argument("--last", required=True, help="Last completed NY exchange date, YYYY-MM-DD")
    parser.add_argument("--collect", action="store_true", help="Read missing months from the provider first")
    args = parser.parse_args()
    check_cutoff(args.last, dt.datetime.now(dt.timezone.utc))
    if args.collect:
        fill(args.cache, args.last, publisher.client())
    export(args.cache, args.destination, args.last)


if __name__ == "__main__":
    main()
