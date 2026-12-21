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
DIRECTORY = "directory.json"
DAILY = "daily.json"
NIGHT = "night.json"
DAILY_FILES = (*FILES, DIRECTORY, DAILY)
PUBLIC_FILES = (*DAILY_FILES, NIGHT)
DAILY_META = dict(version=1, source="alpaca", feed="sip", adjustment="raw", currency="USD", timeframe="1Day")
ENDPOINTS = {
    "calendar": ("paper-api.alpaca.markets", "/v2/calendar"),
    "bars": ("data.alpaca.markets", "/v2/stocks/bars"),
    "snapshots": ("data.alpaca.markets", "/v2/stocks/snapshots"),
}
MAX_FILE = feed.MAX_BYTES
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
            check(frame != "1Day" or daily_status(page))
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


def daily_status(row):
    return (row.get("tradeUpdate") in (None, "corrected") and row.get("error") is None
            and not any(row.get(k) for k in ("isPartial", "refreshError", "inProgress", "provisional",
                                              "isCached", "stale", "isStale", "canceled", "withdrawn")))


def daily_bars(get, date, generated):
    midnight = dt.datetime.combine(dt.date.fromisoformat(date), dt.time(), model.NY)
    limit = min(midnight + DAY, (generated - model.DELAY).astimezone(model.NY))
    rows = minute_bars(get, "sip", midnight, limit, "1Day")
    result = {}
    for symbol, bars in rows.items():
        if not bars or len(bars) != 1:
            continue
        row = bars[0]
        try:
            model._identity(row, symbol, "sip")
            check(daily_status(row) and row.get("timeframe", "1Day") == "1Day"
                  and row.get("tradeDate", date) == date and feed.stamp(row["t"]) == midnight)
            model._prices(row["o"], row["h"], row["l"], row["c"])
            volume = feed.integer(row["v"])
            check(volume > 0)
            result[symbol] = dict(open=row["o"], high=row["h"], low=row["l"], close=row["c"], volume=volume)
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
    return result


def baselines(get, plan):
    rows = daily_bars(get, plan["previousDate"], feed.stamp(plan["generatedAt"]))
    return {symbol: row["close"] for symbol, row in rows.items()}


def daily_layout(items, generated):
    current = items[SYMBOLS[0] + ".json"]
    selected = current if generated >= feed.stamp(current["close"]) else items[SYMBOLS[0] + ".previous.json"][-1]
    for symbol in SYMBOLS:
        row = (items[symbol + ".json"] if selected is current else items[symbol + ".previous.json"][-1])
        check(all(row[k] == selected[k] for k in ("tradeDate", "previousDate", "close")))
    return selected if generated >= feed.stamp(selected["close"]) + model.DELAY else None


def daily(get, items, generated, denied):
    rows = dict.fromkeys(SYMBOLS)
    output = dict(**DAILY_META, generatedAt=model._iso(generated), rows=rows)
    plan = daily_layout(items, generated)
    if not plan or "sip" in denied:
        return output

    def tracked(kind, **params):
        try:
            return get(kind, **params)
        except Denied:
            denied.add("sip")
            raise

    today = daily_bars(tracked, plan["tradeDate"], generated)
    if "sip" in denied:
        return output
    previous = daily_bars(tracked, plan["previousDate"], generated)
    if "sip" not in denied:
        for symbol, values in today.items():
            rows[symbol] = dict(symbol=symbol, tradeDate=plan["tradeDate"], previousDate=plan["previousDate"],
                                previousClose=previous.get(symbol, {}).get("close"), **values)
    return output


def check_daily(data, items, now):
    check(type(data) is dict and data.keys() == {*DAILY_META, "generatedAt", "rows"})
    check(type(data["version"]) is int and all(data[k] == v for k, v in DAILY_META.items()))
    generated = model._public_time(data["generatedAt"])
    check(feed.stamp(items[SYMBOLS[0] + ".json"]["generatedAt"]) <= generated <= now)
    plan = daily_layout(items, generated)
    rows = data["rows"]
    check(type(rows) is dict and rows.keys() == set(SYMBOLS))
    for symbol, row in rows.items():
        if row is None:
            continue
        check(plan and type(row) is dict and row.keys() == {
            "symbol", "tradeDate", "previousDate", "previousClose", "open", "high", "low", "close", "volume"})
        check(row["symbol"] == symbol and row["tradeDate"] == plan["tradeDate"]
              and row["previousDate"] == plan["previousDate"])
        if row["previousClose"] is not None:
            feed.price(row["previousClose"])
        model._prices(row["open"], row["high"], row["low"], row["close"])
        check(type(row["volume"]) is int and feed.integer(row["volume"]) > 0)
    return data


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


def collect(get, plans, prior, refresh=False, quotes=None, denied=None):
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
    if denied is None:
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
    withdraw(result, denied)
    return result


def withdraw(items, denied):
    # A denial supersedes successful reads of that feed, including cached rows.
    for item in items.values():
        for row in (item if type(item) is list else [item]):
            if "boats" in denied:
                row["sessions"]["overnight"] = None
            if "sip" in denied:
                row["previousClose"] = None
                row["sessions"].update(pre=None, regular=None, post=None)


def directory(items, *, legacy=False):
    """Project the checked current sessions only. Never borrow prices from another date."""
    check(items.keys() == FILES.keys())
    rows = {}
    for symbol in SYMBOLS:
        current = items[symbol + ".json"]
        check(current["symbol"] == symbol)
        row = {k: current[k] for k in ("symbol", "generatedAt", "tradeDate", "previousDate",
                                       "close", "end", "through")}
        if not legacy:
            row["previousClose"] = current["previousClose"]
        sessions = current["sessions"]
        row["regularClose"] = transport.regular_close(
            sessions["regular"], feed.stamp(row["close"]), feed.stamp(row["through"]))
        post = sessions["post"]
        row["post"] = None
        if post and all(bar["volume"] > 0 for bar in post):
            # checked() enforces ordered unique minutes, the delay and a safe total volume.
            row["post"] = dict(time=post[-1]["time"], price=post[-1]["close"], open=post[0]["open"],
                               high=max(bar["high"] for bar in post), low=min(bar["low"] for bar in post),
                               volume=sum(bar["volume"] for bar in post))
        rows[symbol] = row
    return dict(version=1 if legacy else 2, rows=rows)


def night_directory(items):
    """Project verified session bars only. Never use indicative bid/ask quotes."""
    check(items.keys() == FILES.keys())
    rows = {}
    for symbol in SYMBOLS:
        current = items[symbol + ".json"]
        previous = items[symbol + ".previous.json"][-1]
        check(current["symbol"] == previous["symbol"] == symbol
              and previous["tradeDate"] == current["previousDate"])
        row = {k: current[k] for k in ("symbol", "generatedAt", "tradeDate", "previousDate",
                                       "nightStart", "preStart", "through", "previousClose")}
        row.update(overnight=None, previousPost=None)
        bars = [b for b in current["sessions"]["overnight"] or () if b["volume"] > 0]
        if bars:
            row["overnight"] = dict(time=bars[-1]["time"], price=bars[-1]["close"], open=bars[0]["open"],
                                    high=max(b["high"] for b in bars), low=min(b["low"] for b in bars),
                                    volume=sum(b["volume"] for b in bars))
        # Immediately after rollover the ending minutes may still be embargoed.
        if previous["through"] == previous["end"]:
            for bar in reversed(previous["sessions"]["post"] or ()):
                if bar["volume"] > 0:
                    row["previousPost"] = dict(time=bar["time"], price=bar["close"], volume=bar["volume"])
                    break
        rows[symbol] = row
    return dict(version=1, source="alpaca", feed="boats", timeframe="1Min", rows=rows)


def checked_snapshot(names, read, now, *, allow_legacy, expected_daily=None):
    check(names == set(PUBLIC_FILES) or allow_legacy and names in (
        FILES.keys(), {*FILES, DIRECTORY}, set(DAILY_FILES)))
    result = {}
    for name in FILES:
        data = read(name)
        check(0 < len(data) <= MAX_FILE)
        obj = json.loads(data.decode("utf8"), object_pairs_hook=feed.unique)
        result[name] = verify_file(name, obj)
    # collect() freezes one layout for all current symbols. Earlier dates may
    # have been retained from a previous round, so keep their own clocks.
    layout = result[SYMBOLS[0] + ".json"]
    for s in SYMBOLS:
        current = result[s + ".json"]
        older = result[s + ".previous.json"]
        check(all(current[k] == layout[k] for k in model.PLAN_FIELDS))
        check(current["previousDate"] == older[-1]["tradeDate"])
        check(feed.stamp(current["generatedAt"]) <= now)
        check(all(d["generatedAt"] <= current["generatedAt"] for d in older))
    if DIRECTORY in names:
        raw = read(DIRECTORY)
        try:
            transport.check_directory(raw, directory(result))
        except ValueError:
            check(allow_legacy)
            transport.check_directory(raw, directory(result, legacy=True))
    if DAILY in names:
        raw = read(DAILY)
        check(0 < len(raw) < 64000)
        data = check_daily(json.loads(raw.decode(), object_pairs_hook=feed.unique), result, now)
        if expected_daily is not None:
            transport.check_directory(raw, expected_daily)
    if NIGHT in names:
        raw = read(NIGHT)
        check(0 < len(raw) < 64000)
        transport.check_directory(raw, night_directory(result))
    return result


def read_tree(oid, now, *, allow_legacy=False, expected_daily=None):
    blobs = transport.tree_blobs(git, oid, PUBLIC_FILES)
    return checked_snapshot(blobs.keys(), lambda name: git("cat-file", "blob", blobs[name]), now,
                            allow_legacy=allow_legacy, expected_daily=expected_daily)


def build_directory(folder, now):
    items = checked_snapshot(*transport.local_files(folder), now, allow_legacy=True)
    return directory(items)


def previous(now):
    remote = git("ls-remote", "--heads", URL, REF).decode().strip()
    if not remote:
        return None, {}
    oid, ref = remote.split()
    check(ref == REF and re.fullmatch("[0-9a-f]{40}", oid))
    if git("for-each-ref", "--format=%(objectname)", REF).decode().strip() != oid:
        git("fetch", "--no-tags", "--no-recurse-submodules", URL, REF)
    return oid, read_tree(oid, now, allow_legacy=True)


def upload(folder, parent, items, now, summary):
    check(items.keys() == FILES.keys())
    for name, obj in items.items():
        feed.save(folder / name, verify_file(name, obj))
    feed.save(folder / DIRECTORY, directory(items))
    feed.save(folder / DAILY, check_daily(summary, items, now))
    feed.save(folder / NIGHT, night_directory(items))
    git("read-tree", "--empty")
    git("add", "--", *PUBLIC_FILES)
    tree = git("write-tree").decode().strip()
    check(read_tree(tree, now, expected_daily=summary) == items)
    transport.commit_tree(git, REF, parent, tree, "Update delayed US market sessions")


def publish(now, force=False, *, directory_only=False, daily_only=False):
    check(sum((force, directory_only, daily_only)) <= 1)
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
    check(all(p.name == ".git" or p.name in PUBLIC_FILES and p.is_file() and not p.is_symlink()
              for p in folder.iterdir()))
    if directory_only or daily_only:
        parent, old = previous(now)
        check(parent)
        blobs = transport.tree_blobs(git, parent, PUBLIC_FILES)
        if daily_only:
            if DAILY in blobs:
                return "unchanged"
            check(DIRECTORY in blobs)
            get = client()
            plan = daily_layout(old, now)
            calendar = layouts(get, now)
            latest = next(day for day in reversed(calendar) if feed.stamp(day["close"]) <= now)
            check(plan and all(plan[k] == latest[k] for k in ("tradeDate", "previousDate", "close")))
            denied = set()
            summary = check_daily(daily(get, old, now, denied), old, now)
            check(not denied and any(summary["rows"].values()))
            return transport.add_directory(git, folder, REF, parent, DAILY_FILES, DAILY, summary)
        names = set(blobs) | {DIRECTORY}
        return transport.add_directory(git, folder, REF, parent, names, DIRECTORY, directory(old),
                                       legacy=directory(old, legacy=True))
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
    denied = set()
    fresh = collect(get, plans, old, refresh=force, quotes=quotes, denied=denied)
    summary = daily(get, fresh, feed.stamp(last["generatedAt"]), denied)
    withdraw(fresh, denied)
    upload(folder, parent, fresh, now, summary)
    complete = all(v is not None for item in fresh.values()
                   for row in (item if type(item) is list else [item]) for v in row["sessions"].values())
    complete = complete and all(row and row["previousClose"] is not None for row in summary["rows"].values())
    feed.save(mark, last["tradeDate"] if complete and last["through"] == last["end"] else None)
    return "published"


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="also refresh the previous four dates")
    mode.add_argument("--build-directory", type=Path, metavar="DIR",
                      help="verify a flat public snapshot offline and print directory.json")
    mode.add_argument("--daily-only", action="store_true",
                      help="add missing delayed SIP daily bars to a verified sessions branch")
    mode.add_argument("--directory-only", action="store_true",
                      help="publish only directory.json from the verified public branch, without collection")
    args = parser.parse_args()
    try:
        if args.build_directory:
            data = build_directory(args.build_directory, dt.datetime.now(UTC))
            print(json.dumps(data, allow_nan=False, separators=(",", ":")))
            return 0
        with (ROOT / "publisher.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                if args.directory_only or args.daily_only:
                    print("Session publisher busy.", file=sys.stderr)
                    return 1
                return 0
            print(publish(dt.datetime.now(UTC), args.once, directory_only=args.directory_only, daily_only=args.daily_only))
        return 0
    except (ValueError, OverflowError, TypeError, KeyError, OSError, EOFError, Denied, RecursionError,
            subprocess.SubprocessError, http.client.HTTPException):
        print("Session update unavailable. Check the calendar, data permissions and GitHub.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
