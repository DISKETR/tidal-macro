"""Read-only Mac publisher for the delayed BOATS + SIP intraday chart."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import fcntl
import gzip
import io
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import zlib
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / (name + ".py"))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


model = module("venue_model")
transport = module("publish-stock-feed")
feed, git, URL = transport.feed, transport.git, transport.URL
check = feed.check
SYMBOLS = feed.SYMBOLS
BRANCH = "public-sessions-v1"
REF = "refs/heads/" + BRANCH
FILES = {s + suffix: s for s in SYMBOLS for suffix in (".json", ".previous.json")}
ENDPOINTS = {
    "calendar": ("paper-api.alpaca.markets", "/v2/calendar"),
    "bars": ("data.alpaca.markets", "/v2/stocks/bars"),
    "snapshots": ("data.alpaca.markets", "/v2/stocks/snapshots"),
}
MAX_FILE = 1024 * 1024
ID_HEADER = "APCA-API-KEY-ID"
AUTH_HEADER = "APCA-API-SECRET-KEY"
UTC = dt.timezone.utc
DAY = dt.timedelta(days=1)


class Denied(Exception):
    """Explicit permission withdrawal, distinct from a transport failure."""


def headers():
    # Only these two settings are ever read into request headers. Never put
    # provider headers in process arguments, Git's environment or diagnostics.
    location = Path.home() / "Library/Application Support/tidal-macro/watchlist/config/backend.env"
    fd = os.open(location, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "r", encoding="utf-8") as stream:
        meta = os.fstat(fd)
        check(stat.S_ISREG(meta.st_mode) and meta.st_uid == os.getuid() and not meta.st_mode & 0o077
              and meta.st_nlink == 1 and meta.st_size <= 8192)
        allowed = {"ALPACA_API_KEY": ID_HEADER, "ALPACA_SECRET_KEY": AUTH_HEADER}
        result = {}
        for line in stream:
            name, _, value = line.rstrip("\r\n").partition("=")
            if name in allowed:
                check(allowed[name] not in result and re.fullmatch(r"[!-~]{1,256}", value))
                result[allowed[name]] = value
    check(len(result) == 2)
    return result


def client():
    auth = {**headers(), "Accept-Encoding": "gzip"}

    def get(kind, **params):
        host, path = ENDPOINTS[kind]
        for attempt in range(2):
            connection = http.client.HTTPSConnection(host, timeout=18)
            try:
                connection.request("GET", path + "?" + urlencode(params), headers=auth)
                response = connection.getresponse()
                if response.status in (401, 403):
                    raise Denied()
                if response.status == 429 or response.status >= 500:
                    raise OSError("provider unavailable")
                check(response.status == 200 and response.headers.get_content_type() == "application/json")
                body = response.read(2_500_001)
                check(len(body) <= 2_500_000)
                encoding = response.headers.get("Content-Encoding", "identity").lower()
                check(encoding in ("gzip", "identity"))
                if encoding == "gzip":
                    with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
                        body = stream.read(2_500_001)
                    check(len(body) <= 2_500_000)
                return json.loads(body.decode(), object_pairs_hook=feed.unique)
            except (OSError, EOFError, zlib.error, http.client.HTTPException) as err:
                if attempt:
                    raise OSError("market data unavailable") from err
                time.sleep(.75)
            finally:
                connection.close()
    return get


def utc(t):
    return t.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def minute_bars(get, source, start, end, frame="1Min"):
    """One instrument can span multiple pages. Never treat a truncated list as a full day."""
    check(source in ("boats", "sip") and frame in ("1Min", "1Day"))
    buckets = {s: [] for s in SYMBOLS}
    if start >= end:
        return buckets
    params = dict(symbols=",".join(SYMBOLS), feed=source, timeframe=frame, adjustment="raw",
                  start=utc(start), end=utc(end - dt.timedelta(seconds=1)), limit=8000, sort="asc")
    pages = set()
    try:
        for _ in range(10):
            page = get("bars", **params)
            check(isinstance(page, dict) and page.get("error") is None and "bars" in page)
            # Check declarations on every page before attaching its rows to
            # the request's feed. Never infer a conflicting page is eligible.
            expected = dict(feed=source, source="alpaca", timeframe=frame, adjustment="raw",
                            currency="USD")
            check(all(page.get(key, v) == v for key, v in expected.items())
                  and page.get("isMock", False) is False and not page.get("invalidateQuote")
                  and not page.get("isPartial") and not page.get("refreshError")
                  and "symbol" not in page and "S" not in page)
            data = page["bars"]
            if data is None:
                data = {}
            check(type(data) is dict and data.keys() <= buckets.keys())
            for symbol, rows in data.items():
                check(type(rows) is list and len(rows) + len(buckets[symbol]) <= 1440)
                buckets[symbol].extend(rows)
            cursor = page.get("next_page_token")
            if cursor is None:
                return buckets
            check(isinstance(cursor, str) and 0 < len(cursor) <= 2048 and cursor not in pages)
            pages.add(cursor)
            params["page_token"] = cursor
    except Denied:
        return dict.fromkeys(SYMBOLS)
    raise ValueError("incomplete pagination")


def baselines(get, plan):
    day = dt.date.fromisoformat(plan["previousDate"])
    midnight = dt.datetime.combine(day, dt.time(), model.NY)
    limit = min(midnight + DAY, (feed.stamp(plan["generatedAt"]) - model.DELAY).astimezone(model.NY))
    rows = minute_bars(get, "sip", midnight, limit, "1Day")
    prices = {}
    for symbol, bars in rows.items():
        if bars and len(bars) == 1:
            row = bars[0]
            try:
                if (feed.stamp(row["t"]) == midnight and row.get("symbol", symbol) == symbol
                        and row.get("S", symbol) == symbol and row.get("feed", "sip") == "sip"
                        and row.get("source", "alpaca") == "alpaca" and row.get("timeframe", "1Day") == "1Day"
                        and row.get("adjustment", "raw") == "raw" and not row.get("error")
                        and row.get("currency", "USD") == "USD" and not row.get("inProgress")
                        and not row.get("provisional") and feed.integer(row["v"]) >= 0
                        and feed.price(row["l"]) <= feed.price(row["o"]) <= feed.price(row["h"])
                        and not row.get("isMock") and not row.get("invalidateQuote")
                        and row.get("tradeUpdate") in (None, "corrected")
                        and feed.price(row["l"]) <= feed.price(row["c"]) <= feed.price(row["h"])):
                    prices[symbol] = row["c"]
            except (KeyError, TypeError, ValueError, OverflowError):
                continue
    return prices


def references(get, plan=None):
    # Latest quotes are indicative. No ask, midpoint, or delayed snapshot
    # trade can fill a minute candle or substitute for the SIP close.
    if plan and plan["generatedAt"] >= plan["preStart"]:
        return {}
    try:
        values = get("snapshots", symbols=",".join(SYMBOLS), feed="overnight")
        check(type(values) is dict and values.keys() <= set(SYMBOLS))
        return {s: q.get("latestQuote") for s, q in values.items()
                if isinstance(q, dict) and q.get("symbol", s) == s and q.get("S", s) == s
                and q.get("source", "alpaca") == "alpaca" and q.get("feed", "overnight") == "overnight"
                and q.get("currency", "USD") == "USD" and not q.get("invalidateQuote")
                and not q.get("error") and not q.get("isMock")}
    except (Denied, ValueError, OSError, http.client.HTTPException):
        return {}


def collect_day(get, layout, quotes=None):
    night, morning, cutoff = [feed.stamp(layout[name]) for name in ("nightStart", "preStart", "through")]
    with ThreadPoolExecutor(max_workers=3) as pool:
        before = pool.submit(minute_bars, get, "boats", night, min(morning, cutoff))
        after = pool.submit(minute_bars, get, "sip", morning, cutoff)
        base = pool.submit(baselines, get, layout)
        if quotes is None:
            quotes = references(get, layout)
        boats, sip, close = before.result(), after.result(), base.result()
    return {s: model.build(s, layout, close.get(s), quotes.get(s), boats[s], sip[s]) for s in SYMBOLS}


def layouts(get, now):
    day = now.astimezone(model.NY).date()
    raw = get("calendar", start=str(day - 28 * DAY), end=str(day + 2 * DAY))
    current = model.plan(raw, now)
    days = [current]
    for _ in range(4):
        raw = [row for row in raw if row["date"] < days[0]["tradeDate"]]
        days.insert(0, model.plan(raw, now))
    return days


def verify_file(name, obj):
    s = FILES[name]
    if name.endswith(".previous.json"):
        check(type(obj) is list and len(obj) == 4)
        for day in obj:
            model.checked(day, s)
            check(day["reference"] is None)
        check(all(b["previousDate"] == a["tradeDate"] for a, b in zip(obj, obj[1:])))
    else:
        model.checked(obj, s)
    return obj


def collect(get, plans, prior, refresh=False, quotes=None):
    day = plans[-1]
    # Omission of a previously known exchange date must not change the
    # previous-close basis or drop a trading date from the four-day chain.
    if prior:
        selected = {layout["tradeDate"]: layout for layout in plans}
        for payload in prior.values():
            for old in (payload if type(payload) is list else [payload]):
                d = old["tradeDate"]
                if plans[0]["tradeDate"] <= d <= day["tradeDate"]:
                    check(d in selected and selected[d]["previousDate"] == old["previousDate"])
    denied = set()

    def tracked(kind, **params):
        try:
            return get(kind, **params)
        except Denied:
            if kind == "bars":
                denied.add(params["feed"])
            raise

    current = collect_day(tracked, day, quotes) if quotes is not None else collect_day(tracked, day)
    # Refresh the embargoed tail of the preceding session after rollover.
    # Never reuse a cache on a change of calendar, eligibility or feed coverage.
    def reusable(s):
        old = prior.get(s + ".previous.json")
        return (old and len(old) == 4 and all(v is not None for v in current[s]["sessions"].values())
                and all(all(row[k] == plan[k] for k in model.PLAN_FIELDS - {"generatedAt"})
                        and all(v is not None for v in row["sessions"].values())
                        for row, plan in zip(old, plans[:-1])))
    reuse = not refresh and not denied and all(reusable(s) for s in SYMBOLS)
    previous = [] if reuse else [collect_day(tracked, plan) for plan in plans[:-1]]
    result = {}
    for s in SYMBOLS:
        name, archive = s + ".json", s + ".previous.json"
        last = prior.get(name)
        if last:
            check(last["generatedAt"] < day["generatedAt"] and last["tradeDate"] <= day["tradeDate"])
            # Timestamps on indicative quotes are independent of file generation.
            q, baseline = current[s]["reference"], last["reference"]
            if last["tradeDate"] == day["tradeDate"] and q:
                if not baseline and q["time"] <= last["generatedAt"]:
                    current[s]["reference"] = None
                elif baseline and q["time"] <= baseline["time"]:
                    current[s]["reference"] = baseline
        result[name] = current[s]
        result[archive] = prior[archive] if reuse else [snapshot[s] for snapshot in previous]
        # A denial on any date supersedes successful reads of that same feed,
        # including cached rows, other pages, and an apparently valid close.
        for row in [current[s], *result[archive]]:
            if "boats" in denied:
                row["sessions"]["overnight"] = None
            if "sip" in denied:
                row["previousClose"] = None
                row["sessions"].update(pre=None, regular=None, post=None)
    return result


def read_tree(oid, now):
    listing = git("ls-tree", "-l", "-z", oid).decode("ascii")
    blobs = {}
    for record in filter(None, listing.split("\0")):
        meta, name = record.split("\t", 1)
        mode, kind, blob, size = meta.split()
        check(mode == "100644" and kind == "blob" and 0 < int(size) <= MAX_FILE)
        check(name in FILES and name not in blobs)
        blobs[name] = blob
    check(blobs.keys() == FILES.keys())
    result = {}
    for name, blob in blobs.items():
        data = git("cat-file", "blob", blob)
        obj = json.loads(data.decode("utf8"), object_pairs_hook=feed.unique)
        result[name] = verify_file(name, obj)
    for s in SYMBOLS:
        current = result[s + ".json"]
        older = result[s + ".previous.json"]
        check(current["previousDate"] == older[-1]["tradeDate"])
        check(feed.stamp(current["generatedAt"]) <= now)
        check(all(d["generatedAt"] <= current["generatedAt"] for d in older))
    return result


def previous(now):
    remote = git("ls-remote", "--heads", URL, REF).decode().strip()
    if not remote:
        return None, {}
    oid, ref = remote.split()
    check(ref == REF and re.fullmatch("[0-9a-f]{40}", oid))
    if git("for-each-ref", "--format=%(objectname)", REF).decode().strip() != oid:
        git("fetch", "--no-tags", "--no-recurse-submodules", URL, REF)
    return oid, read_tree(oid, now)


def upload(folder, parent, items, now):
    check(items.keys() == FILES.keys())
    for name, obj in items.items():
        feed.save(folder / name, verify_file(name, obj))
    git("read-tree", "--empty")
    git("add", "--", *FILES)
    tree = git("write-tree").decode().strip()
    check(read_tree(tree, now) == items)
    commit = git("commit-tree", tree, *(("-p", parent) if parent else ()),
                 "-m", "Update delayed US market sessions").decode().strip()
    git("update-ref", REF, commit)
    git("push", "--no-follow-tags", "--recurse-submodules=no", URL, REF + ":" + REF)


def publish(now, force=False):
    check(len(FILES) == 58 and all(re.fullmatch("[A-Z]+", s) for s in SYMBOLS))
    # Use the same pinned, non-interactive Git transport as the IEX job, in
    # its own repo. No worktree from the data branch is ever executed.
    folder = ROOT / "snapshot"
    folder.mkdir(mode=0o700, exist_ok=True)
    check(not folder.is_symlink() and not (folder / ".git").is_symlink())
    if not (folder / ".git").exists():
        check(not any(folder.iterdir()))
        git("init", "--quiet", "--template=", "--initial-branch", BRANCH)
    check((folder / ".git").is_dir() and git("symbolic-ref", "HEAD").decode().strip() == REF)
    check(all(p.name == ".git" or p.name in FILES and p.is_file() and not p.is_symlink()
              for p in folder.iterdir()))
    get = client()
    # Capture the indicative quote before freezing this batch's cutoff. A
    # quote that arrives during an earlier bars request would appear future.
    quotes = references(get) if (
        now.astimezone(model.NY).hour >= 20 or now.astimezone(model.NY).hour < 4) else {}
    now = dt.datetime.now(UTC)
    plans = layouts(get, now)
    last = plans[-1]
    mark = ROOT / "last-run.json"
    if (not force and mark.is_file() and last["through"] == last["end"]
            and json.loads(mark.read_text()) == last["tradeDate"]):
        return "closed"
    parent, old = previous(now)
    fresh = collect(get, plans, old, refresh=force, quotes=quotes)
    upload(folder, parent, fresh, now)
    complete = all(v is not None for item in fresh.values()
                   for row in (item if type(item) is list else [item]) for v in row["sessions"].values())
    feed.save(mark, last["tradeDate"] if complete and last["through"] == last["end"] else None)
    return "published"


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="also refresh the previous four dates")
    args = parser.parse_args()
    try:
        with (ROOT / "publisher.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return 0
            print(publish(dt.datetime.now(UTC), args.once))
        return 0
    except (ValueError, OverflowError, TypeError, KeyError, OSError, EOFError, Denied, RecursionError,
            subprocess.SubprocessError, http.client.HTTPException):
        print("Session update unavailable. Check the calendar, data permissions and GitHub.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
