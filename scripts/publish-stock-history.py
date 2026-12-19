"""Separate, low-frequency, read-only IEX history publisher for the public stock desk."""
import argparse
import datetime as dt
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parent


def module(filename):
    spec = importlib.util.spec_from_file_location(filename, ROOT / (filename + ".py"))
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


history = module("export-stock-history")
transport = module("publish-stock-feed")
feed, git, URL = history.feed, transport.git, transport.URL
BRANCH = "public-history-v1"
REF = "refs/heads/" + BRANCH
FILES = {s + ".json": s for s in history.SYMBOLS}


def now():
    return dt.datetime.now(dt.timezone.utc)


def slot(instant):
    # Catch up after sleep. The midnight pass closes daily/weekly/monthly
    # buckets; the weekday afternoon passes refresh the rolling 5-minute week.
    local = instant.astimezone(feed.NY)
    minute = local.hour * 60 + local.minute
    if minute < 30:
        return None
    period = 0 if local.weekday() >= 5 else int(minute >= 750) + int(minute >= 1005)
    return f"{local.date()}-{period}"


def read_tree(oid):
    names = {}
    for line in filter(None, git("ls-tree", "-l", "-z", oid).decode("ascii").split("\0")):
        meta, name = line.split("\t", 1)
        mode, kind, blob, size = meta.split()
        feed.check(mode == "100644" and kind == "blob" and name in FILES and name not in names)
        feed.check(0 < int(size) <= history.MAX_BYTES)
        names[name] = blob
    feed.check(names.keys() == FILES.keys())
    rows = {}
    for name, blob in names.items():
        raw = git("cat-file", "blob", blob)
        feed.check(len(raw) <= history.MAX_BYTES)
        payload = json.loads(raw.decode("utf8"), object_pairs_hook=feed.unique)
        rows[name] = history.checked(payload, FILES[name])
    return rows


def previous():
    listing = git("ls-remote", "--heads", URL, REF).decode("ascii").strip()
    if not listing:
        return None, {}
    head, ref = listing.split()
    feed.check(ref == REF and re.fullmatch("[0-9a-f]{40}", head))
    if head != git("for-each-ref", "--format=%(objectname)", REF).decode("ascii").strip():
        git("fetch", "--no-tags", "--no-recurse-submodules", URL, REF)
    return head, read_tree(head)


def observed(window):
    if not window:
        return None
    return tuple(window.get(k) for k in ("bars", "regularCalendar", "historyAffectedTradingDates",
                                        "historyIntegrityAt", "tradingDate"))


def older_daily_row(candidate, prior):
    # A response can have a new retrieval time and still replay a daily bar
    # from before a correction. Keep the last verified window intact.
    rows = {feed.stamp(row["time"]): row for row in prior["bars"]}
    for row in candidate["bars"]:
        t = row["time"]
        saved = rows.get(feed.stamp(t))
        if saved is not None:
            new = feed.stamp(candidate["dailyObservedAfterNyDay"][t])
            old = feed.stamp(prior["dailyObservedAfterNyDay"][saved["time"]])
            if new < old or (new == old and {**saved, "time": t} != row):
                return True
    return False


def same_verified_week(raw, prior, symbol):
    # An identical read can outlive the service's bounded proof cache. Reuse
    # the old *whole* window only if every observable, clock and calendar
    # field agrees. A partial proof or a reported conflict takes precedence.
    if (not prior or raw.get("coverageStatus") != "cached" or raw.get("isCached") is not True
            or "regularBarEvidence" in raw or raw.get("historyAffectedTradingDates")
            or prior.get("historyAffectedTradingDates") or raw.get("historyIntegrityAt")):
        return False
    restored = history.project({**raw, "regularBarEvidence": prior["regularBarEvidence"]}, symbol, "1W")
    return (restored == {**prior, "coverageStatus": "cached", "isCached": True} and
            len(raw["bars"]) == len(prior["bars"]))


def choose(raw, prior, symbol, grain, withdrawn=None):
    if raw is None:  # a transport outage alone cannot withdraw a known-good window
        return prior
    if grain == "1W" and same_verified_week(raw, prior, symbol):
        return prior
    try:
        candidate = history.project(raw, symbol, grain)
    except (KeyError, ValueError, TypeError, OverflowError):
        return None
    if not candidate:
        return None
    if withdrawn and feed.stamp(candidate["asOf"]) <= feed.stamp(withdrawn):
        return None
    if not prior:
        return candidate
    seen, old = feed.stamp(candidate["asOf"]), feed.stamp(prior["asOf"])
    if seen < old or feed.stamp(candidate["fetchedThrough"]) < feed.stamp(prior["fetchedThrough"]):
        return prior
    if seen == old:
        # Compare the same visible buckets. A duplicate withdrawal may have
        # been applied to this window by another range on the previous pass.
        if prior["historyAffectedTradingDates"]:
            days = sorted(set(prior["historyAffectedTradingDates"] + candidate["historyAffectedTradingDates"]))
            candidate = history.project({**candidate, "historyAffectedTradingDates": days}, symbol, grain)
        return prior if observed(candidate) == observed(prior) else None
    if grain == "1Y" and older_daily_row(candidate, prior):
        return prior
    # A later confirmation matters even if the prices are unchanged. Keeping
    # the later clock prevents a subsequently delayed response undoing it.
    return candidate


def assemble(symbol, prior, raw, stamp):
    stops = prior.get("withdrawnAt", {})
    before = prior.get("windows", {})
    choices = {}
    for grain in history.WINDOWS:
        stop = stops.get(grain, prior.get("generatedAt")) if grain in before and before[grain] is None else None
        choices[grain] = choose(raw[grain], before.get(grain), symbol, grain, stop)
    windows, affected = history.reconcile(choices, raw, prior, stamp, symbol)
    # Distinguish another explicit revocation from a timeout or a rejected
    # replay. Even an already empty file may now have a later cutoff.
    block_all = any(isinstance(row, dict) and row.get("symbol", symbol) == symbol
                    and row.get("S", symbol) == symbol and history._notice_days(row) is None
                    for row in raw.values())
    withdrawn = {}
    for grain, value in windows.items():
        if value is not None:
            continue
        item = raw[grain]
        denied = item is not None and history.project(item, symbol, grain) is None
        already_empty = grain in before and before[grain] is None
        if already_empty and not (block_all or denied):
            withdrawn[grain] = stops.get(grain, prior["generatedAt"])
        else:
            withdrawn[grain] = stamp
    if (prior and before == windows and withdrawn == stops
            and affected == prior.get("affectedAt", {})):
        return prior
    if prior:
        feed.check(feed.stamp(stamp) > feed.stamp(prior["generatedAt"]))
    obj = dict(version=1, symbol=symbol, generatedAt=stamp, windows=windows)
    if withdrawn:
        obj["withdrawnAt"] = withdrawn
    if affected:
        obj["affectedAt"] = affected
    return history.checked(obj, symbol)


def collect(old):
    def load(name):
        symbol = FILES[name]
        prior = old.get(name, {})
        readings = {}
        reads = 0
        for grain in history.WINDOWS:
            raw = history.read_window(symbol, grain)
            readings[grain] = raw
            # A denial/invalid response ({}) is different from an outage
            # (None), even if all the other requests timed out.
            reads += raw is not None
            time.sleep(.4)
        stamp = now().isoformat(timespec="microseconds").replace("+00:00", "Z")
        return name, assemble(symbol, prior, readings, stamp), reads

    with ThreadPoolExecutor(max_workers=2) as pool:
        batch = list(pool.map(load, FILES))
    feed.check(any(reads for _, _, reads in batch))
    fresh = {name: obj for name, obj, _ in batch}
    if not old:
        feed.check(all(any(row["windows"].values()) for row in fresh.values()))
    return fresh


def push(repo, head, fresh):
    feed.check(fresh.keys() == FILES.keys())
    for name, symbol in FILES.items():
        feed.save(repo / name, history.checked(fresh[name], symbol))
    git("read-tree", "--empty")
    git("add", "--", *FILES)
    oid = git("write-tree").decode("ascii").strip()
    feed.check(read_tree(oid) == fresh)
    commit = git("commit-tree", oid, *(("-p", head) if head else ()),
                 "-m", "Refresh verified IEX chart history").decode("ascii").strip()
    git("update-ref", REF, commit)
    git("push", "--no-follow-tags", "--recurse-submodules=no", URL, REF + ":" + REF)


def publish():
    feed.check(len(FILES) == 29 and all(re.fullmatch("[A-Z]+", s) for s in FILES.values()))
    repo = ROOT / "snapshot"
    repo.mkdir(mode=0o700, exist_ok=True)
    feed.check(not repo.is_symlink() and not (repo / ".git").is_symlink())
    if not (repo / ".git").exists():
        feed.check(not any(repo.iterdir()))
        git("init", "--quiet", "--template=", "--initial-branch", BRANCH)
    feed.check((repo / ".git").is_dir() and git("symbolic-ref", "HEAD").decode().strip() == REF)
    feed.check(all(p.name == ".git" or p.name in FILES and p.is_file() and not p.is_symlink()
                   for p in repo.iterdir()))
    head, old = previous()
    fresh = collect(old)
    if fresh != old:
        push(repo, head, fresh)
    return "unchanged" if fresh == old else "published"


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="publish now, regardless of the schedule")
    args = parser.parse_args()
    try:
        with (ROOT / "history.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return 0
            mark = ROOT / "last-run.json"
            period = slot(now())
            if not args.once and (not period or mark.is_file() and json.loads(mark.read_text()) == period):
                return 0
            print(publish())
            feed.save(mark, period)
        return 0
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError, subprocess.SubprocessError):
        print("History publication failed. Check collection, verification and GitHub access.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
