"""Publish the reviewed IEX projection to its dedicated GitHub data branch."""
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
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parent
EXPORT = ROOT / "export-stock-feed.py"
spec = importlib.util.spec_from_file_location("export_stock_feed", EXPORT)
feed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feed)
FILES = {s + ".json": s for s in feed.SYMBOLS}
DIRECTORY = "directory.json"
PUBLIC_FILES = (*FILES, DIRECTORY)
MAX_POINTS = 40
URL = "https://github.com/DISKETR/tidal-macro.git"
BRANCH = "public-iex-v1"
REF = "refs/heads/" + BRANCH
HELPER = 'credential.helper=!"$TIDAL_GH" auth git-credential'


def trading_hours(now):
    local = now.astimezone(feed.NY)
    return local.weekday() < 5 and 240 <= local.hour * 60 + local.minute <= 1215


def git(*args):
    # Do not inherit alternate worktrees, URL rewrites, credential helpers,
    # signing hooks, tracing or authentication environment variables.
    env = dict(HOME=str(Path.home()), PATH="/usr/bin:/bin", TIDAL_GH=str(ROOT / "gh"),
               GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null", GIT_TERMINAL_PROMPT="0",
               GIT_ALLOW_PROTOCOL="https", GH_PROMPT_DISABLED="1")
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        value = os.environ.get(key, "")
        local = re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):([0-9]{1,5})/?", value)
        if local and 1 <= int(local[1]) <= 65535:
            env[key] = value
    cmd = ["/usr/bin/git", "-c", "credential.helper=", "-c", HELPER,
           "-c", "user.name=JACK", "-c", "user.email=152692718+DISKETR@users.noreply.github.com",
           "-c", "core.hooksPath=/dev/null", "-c", "http.followRedirects=false", *args]
    return subprocess.run(cmd, cwd=ROOT / "snapshot", env=env, check=True, timeout=60,
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def payload(raw, symbol):
    # Re-validate both the prior public commit and the isolated export.
    feed.check(len(raw) <= feed.MAX_BYTES)
    obj = json.loads(raw.decode("utf8"), object_pairs_hook=feed.unique)
    feed.check(isinstance(obj, dict) and set(obj) == {"symbol", "version", "generatedAt", "quote", "history"})
    feed.check(type(obj["version"]) is int and obj["version"] == 1 and obj["symbol"] == symbol)
    generated = feed.stamp(obj["generatedAt"])
    feed.check(generated <= dt.datetime.now(dt.timezone.utc))
    for name, project, clock in (("quote", feed.quote, "receivedAt"), ("history", feed.history, "asOf")):
        if obj[name] is not None:
            projected = project(obj[name], symbol)
            # Python treats False and 0 as equal. Preserve JSON scalar types
            # when checking the signed-off projection, including flat trades.
            feed.check(json.dumps(projected, sort_keys=True, allow_nan=False) ==
                       json.dumps(obj[name], sort_keys=True, allow_nan=False))
            feed.check(feed.stamp(projected[clock]) <= generated)
            obj[name] = projected
    return obj


def read_folder(folder):
    feed.check(folder.is_dir() and not folder.is_symlink())
    feed.check({p.name for p in folder.iterdir()} == FILES.keys())
    rows = {}
    for name, symbol in FILES.items():
        path = folder / name
        feed.check(not path.is_symlink() and path.is_file() and path.stat().st_size <= feed.MAX_BYTES)
        rows[name] = payload(path.read_bytes(), symbol)
    return rows


def directory(stocks):
    """Project the final 29 validated stock files, never the local proof cache."""
    feed.check(stocks.keys() == FILES.keys())
    rows = {}
    for name, symbol in FILES.items():
        stock = stocks[name]
        feed.check(stock["symbol"] == symbol)
        history = stock["history"]
        summary = None
        if history is not None and history["bars"]:
            # payload() already excluded unverified and still-forming minutes.
            # Sample actual bars by index, including both ends even across gaps.
            bars = history["bars"]
            if len(bars) > MAX_POINTS:
                bars = [bars[i * (len(bars) - 1) // (MAX_POINTS - 1)] for i in range(MAX_POINTS)]
            summary = dict(tradingDate=history["tradingDate"], asOf=history["asOf"],
                           points=[[bar["time"], bar["close"]] for bar in bars])
        rows[symbol] = dict(generatedAt=stock["generatedAt"], quote=stock["quote"], history=summary)
    return dict(version=1, rows=rows)


def snapshot(oid, *, allow_legacy=False):
    # No checkout of untrusted Git trees. Only normal, non-executable blobs.
    entries = git("ls-tree", "-l", "-z", oid).decode("ascii").split("\0")
    blobs = {}
    for line in filter(None, entries):
        meta, name = line.split("\t", 1)
        mode, kind, blob, size = meta.split()
        feed.check(mode == "100644" and kind == "blob" and name in PUBLIC_FILES and name not in blobs)
        feed.check(0 < int(size) <= feed.MAX_BYTES)
        blobs[name] = blob
    indexed = DIRECTORY in blobs
    feed.check(blobs.keys() == set(PUBLIC_FILES) or allow_legacy and blobs.keys() == FILES.keys())
    stocks = {name: payload(git("cat-file", "blob", blobs[name]), symbol) for name, symbol in FILES.items()}
    if indexed:
        # A directory is never a source of quotes or bars. Check even JSON
        # scalar types (Python equality would accept True in place of 1).
        raw = git("cat-file", "blob", blobs[DIRECTORY])
        feed.check(len(raw) <= feed.MAX_BYTES)
        actual = json.loads(raw.decode("utf8"), object_pairs_hook=feed.unique)
        feed.check(json.dumps(actual, sort_keys=True, allow_nan=False) ==
                   json.dumps(directory(stocks), sort_keys=True, allow_nan=False))
    return stocks, indexed


def previous():
    listing = git("ls-remote", "--heads", URL, REF).decode("ascii").strip()
    if not listing:
        return None, {}, False
    head, ref = listing.split()
    feed.check(ref == REF and re.fullmatch("[0-9a-f]{40}", head))
    if head != git("for-each-ref", "--format=%(objectname)", REF).decode("ascii").strip():
        git("fetch", "--no-tags", "--no-recurse-submodules", URL, REF)
    stocks, indexed = snapshot(head, allow_legacy=True)
    return head, stocks, indexed


def observations(obj):
    # Poll clocks and delivery provenance alone are not new market evidence.
    # Trade times, prices, volumes, revisions, stale state and proof changes are.
    ignore = {"generatedAt", "asOf", "receivedAt", "requestedEnd", "fetchedThrough", "isCached", "coverageStatus"}
    if isinstance(obj, dict):
        out = {k: observations(v) for k, v in obj.items() if k not in ignore}
        if "regularBarEvidence" in obj:
            # Crossing the end of a verified minute changes what the chart
            # can show even when the two upstream OHLCV arrays are identical.
            through = min(feed.stamp(obj[k]) for k in ("asOf", "requestedEnd", "fetchedThrough"))
            last_start = through - dt.timedelta(minutes=1)
            out["elapsedVerified"] = sum(feed.stamp(t) <= last_start
                                         for t in obj["regularBarEvidence"]["verifiedTimes"])
        return out
    return obj


def guarded_update(prior, candidate):
    """Reject each regressing channel independently, never a withdrawal."""
    result = dict(candidate)
    for key, clock, regressed in (("quote", "receivedAt", feed.regressed_quote),
                                  ("history", "asOf", feed.regressed_history)):
        current, previous = candidate[key], prior[key]
        if current is None:
            continue
        if previous is None:
            # A previously withdrawn channel needs a new verification.
            if feed.stamp(current[clock]) <= feed.stamp(prior["generatedAt"]):
                result[key] = None
        elif regressed(current, previous):
            # feed.quote has already required every higher revision to be
            # verified. Only such a revision may replace a later trade.
            result[key] = previous
    if all(prior[k] == result[k] for k in ("quote", "history")):
        return prior
    # A retained channel may have been verified later than the rejected read.
    if feed.stamp(result["generatedAt"]) < feed.stamp(prior["generatedAt"]):
        result["generatedAt"] = prior["generatedAt"]
    return result


def prior_for_export(cache, public):
    # A newer, fully verified local read may differ only in proof timestamps.
    # The exporter needs this precise read when the backend evicts its proof.
    local = feed.previous(cache, public["symbol"])
    if not local or feed.stamp(local["generatedAt"]) < feed.stamp(public["generatedAt"]):
        return public
    candidate = {**public, "generatedAt": local["generatedAt"],
                 "quote": local.get("quote"), "history": local.get("history")}
    return guarded_update(public, candidate) if observations(candidate) == observations(public) else public


def publish(seed=False):
    feed.check(len(FILES) == 29 and all(re.fullmatch("[A-Z]+", s) for s in FILES.values()))
    repo = ROOT / "snapshot"
    repo.mkdir(mode=0o700, exist_ok=True)
    feed.check(not repo.is_symlink() and not (repo / ".git").is_symlink())
    if not (repo / ".git").exists():
        feed.check(not any(repo.iterdir()))
        git("init", "--quiet", "--template=", "--initial-branch", BRANCH)
    feed.check((repo / ".git").is_dir() and git("symbolic-ref", "HEAD").decode().strip() == REF)
    feed.check(all(p.name == ".git" or p.name in PUBLIC_FILES and p.is_file() and not p.is_symlink()
                   for p in repo.iterdir()))
    head, old, indexed = previous()
    cache = ROOT / "verified"
    cache.mkdir(mode=0o700, exist_ok=True)
    feed.check(not cache.is_symlink())
    baseline = {name: prior_for_export(cache, obj) for name, obj in old.items()}
    if seed:
        feed.check(not head)
        fresh = read_folder(ROOT / "seed")
        feed.check(all(p["quote"] and p["history"] for p in fresh.values()))
    else:
        with TemporaryDirectory(prefix="iex-") as temp:
            folder = Path(temp) / "out"
            folder.mkdir()
            cmd = [sys.executable, "-I", "-B", str(EXPORT), str(folder)]
            if old:
                prior = Path(temp) / "prior"
                prior.mkdir()
                for name, obj in baseline.items():
                    feed.save(prior / name, obj)
                cmd += ["--prior", str(prior)]
            subprocess.run(cmd, check=True, timeout=150, stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            fresh = read_folder(folder)

    verified = {name: guarded_update(baseline[name], obj) if name in baseline else obj
                for name, obj in fresh.items()}
    fresh = {name: dict(obj) for name, obj in verified.items()}
    # Only the exporter knows whether missing evidence is safe to reuse.
    # In particular never refill nulls after invalidations or conflicts.
    for name, prior in old.items():
        for channel in ("quote", "history"):
            if observations(fresh[name][channel]) == observations(prior[channel]):
                fresh[name][channel] = prior[channel]
        if observations(fresh[name]) == observations(prior):
            fresh[name] = prior
    # Upgrade the old 29-file tree once, even on a quiet market day.
    changed = not indexed or fresh != old
    if changed:
        push(repo, head, fresh)
    for name, obj in verified.items():
        feed.save(cache / name, obj)
    return "published" if changed else "unchanged"


def push(repo, head, fresh):
    # An isolated index, an explicit path list and exactly the advertised
    # parent avoid carrying a local commit or unrelated staged files upstream.
    for name, obj in fresh.items():
        feed.save(repo / name, obj)
    feed.save(repo / DIRECTORY, directory(fresh))
    git("read-tree", "--empty")
    git("add", "--", *PUBLIC_FILES)
    oid = git("write-tree").decode("ascii").strip()
    staged, _ = snapshot(oid)
    feed.check(staged == fresh)
    commit = git("commit-tree", oid, *(("-p", head) if head else ()),
                 "-m", "Update verified IEX observations").decode("ascii").strip()
    git("update-ref", REF, commit)
    git("push", "--no-follow-tags", "--recurse-submodules=no", URL, REF + ":" + REF)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="run immediately outside scheduled hours")
    parser.add_argument("--seed", action="store_true", help="initialize a new branch from the sibling seed folder")
    args = parser.parse_args()
    if not (args.once or args.seed or trading_hours(dt.datetime.now(dt.timezone.utc))):
        return 0
    try:
        with (ROOT / "publish.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return 0
            print(publish(args.seed))
        return 0
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError, subprocess.SubprocessError):
        print("Stock feed publication failed. Check the export, branch and GitHub access.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
