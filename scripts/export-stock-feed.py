"""Export only checked market fields from the loopback IEX service. No login or upload."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import http.client
import json
import math
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from zoneinfo import ZoneInfo


# Reviewed US entries in ui/stockDirectory.js. Never derive this list from user data.
SYMBOLS = (
    "AAPL", "SPCX", "MU", "GOOG", "INTC", "SNDK", "COHR", "TSM", "NVDA",
    "SKHY", "NOK", "AMZN", "PLTR", "AMD", "ASTS", "CRCL", "ORCL", "SOXL", "RAM",
    "SMCI", "FRVO", "TEM", "TSLA", "MRVL", "AVGO", "META", "CRWV", "ANT", "MSTR",
)
NY = ZoneInfo("America/New_York")
MAX_BYTES = 1024 * 1024
BASE = {"source": "alpaca", "feed": "iex"}
HISTORY = {**BASE, "range": "1D", "timeframe": "1Min", "sessionFilter": "regular", "adjustment": "raw"}
SESSIONS = ("pre", "regular", "post", "closed", "unknown")
TRANSIENT = ("provider_unavailable", "provider_rate_limit", "connection_limit")
CALENDAR_TRANSIENT = ("calendar_unavailable", "calendar_stale")


def check(condition):
    if not condition:
        raise ValueError("invalid market data")


def unique(pairs):
    row = dict(pairs)
    check(len(row) == len(pairs))
    return row


def read_api(endpoint):
    # HTTPConnection never consults proxy/netrc settings or follows redirects.
    conn = http.client.HTTPConnection("127.0.0.1", 8765, timeout=15)
    try:
        conn.request("GET", "/api/v1/" + endpoint, headers={"Accept": "application/json"})
        response = conn.getresponse()
        # The backend also uses 503 for provider_auth and feed_not_entitled.
        # Never translate a definite denial into a retryable network failure.
        transient = response.status == 429 or 500 <= response.status < 600
        check(response.status == 200 or transient)
        if response.headers.get_content_type() != "application/json":
            return None if transient else {}
        body = response.read(MAX_BYTES + 1)
        if transient and not body:
            return None
        check(len(body) <= MAX_BYTES)
        value = json.loads(body.decode("utf8"), object_pairs_hook=unique)
        check(isinstance(value, dict))
        if transient:
            long_history = re.fullmatch(r"stocks/[A-Z]+/bars\?range=(1W|1Y|5Y|ALL)", endpoint)
            retry = TRANSIENT
            if long_history and response.status == 503:
                retry += ("history_timeout",)
                if long_history[1] == "1W":
                    retry += CALENDAR_TRANSIENT
            if not value or set(value) == {"error"} and value["error"] in retry:
                return None
            # A failed long-history request can still carry a cross-window
            # withdrawal. Never allow the error body to become a valid chart.
            if long_history and any(k in value for k in ("historyAffectedTradingDates", "historyPendingTradingDates",
                    "historyIntegrityPending", "historyIntegrityAt", "invalidateQuote", "tradeUpdate",
                    "displayMaskAll", "displayMaskedDays")):
                return {**value, "coverageStatus": "withheld"}
            return {}
        return value
    except (OSError, http.client.HTTPException):
        return None
    except (ValueError, RecursionError):
        return {}
    finally:
        conn.close()


def stamp(value):
    check(isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z", value))
    return dt.datetime.fromisoformat(value[:-1] + "+00:00")


def date(value):
    check(isinstance(value, str) and dt.date.fromisoformat(value).isoformat() == value)
    return value


def ny_day(t):
    return t.astimezone(NY).date().isoformat()


def price(value):
    check(type(value) in (int, float) and math.isfinite(value) and value > 0)
    return value


def integer(value):
    check(type(value) in (int, float) and 0 <= value <= 2**53 - 1 and int(value) == value)
    return int(value)


def identity(row, symbol):
    check(isinstance(row, dict) and symbol in SYMBOLS)
    expected = {**BASE, "symbol": symbol, "S": symbol, "currency": "USD",
                "x": "V", "tradeExchange": "V", "venueCode": "V", "adjustment": "raw"}
    check(all(row.get(key, default) == default for key, default in expected.items()))
    check(row.get("isMock", False) is False)


def quote(q, symbol):
    identity(q, symbol)
    expected = {"symbol": symbol, **BASE, "currency": "USD", "isMock": False}
    check(all(q[k] == v for k, v in expected.items()))
    check(q.get("sessionFeed", "iex") == "iex" and q.get("sessionProvider", "alpaca") == "alpaca")
    check(q.get("error") is None and not q.get("unavailable") and not q.get("invalidateQuote"))
    check(q.get("tradeUpdate") in (None, "corrected") and q.get("quoteIntegrity") in (None, "verified"))
    rev = integer(q.get("quoteRevision", 0))
    check(not rev or q.get("quoteIntegrity") == "verified")
    event, received = stamp(q["eventTime"]), stamp(q["receivedAt"])
    check(event <= received <= dt.datetime.now(dt.timezone.utc))
    check(date(q["tradingDate"]) == ny_day(event) and q["session"] in SESSIONS)
    check(type(q["isStale"]) is bool and type(q["isCached"]) is bool)
    out = {**expected, "price": price(q["price"]), "previousClose": None, "baselineDate": None,
           "change": None, "changePercent": None}
    for k in ("eventTime", "receivedAt", "tradingDate", "session", "isStale", "isCached"):
        out[k] = q[k]
    if any(k in q for k in ("venueCode", "tradeExchange", "x")):
        out["venueCode"] = "V"
    if rev:
        out.update(quoteRevision=rev, quoteIntegrity="verified")
    if q.get("tradeUpdate"):
        out["tradeUpdate"] = "corrected"
    for k in ("open", "high", "low", "volume"):
        out[k] = None if q.get(k) is None else (integer if k == "volume" else price)(q[k])
    if q.get("previousClose") is not None and q.get("baselineDate") is not None:
        baseline = price(q["previousClose"])
        check(date(q["baselineDate"]) < q["tradingDate"])
        delta = out["price"] - baseline
        pct = 100 * delta / baseline
        check(math.isfinite(pct))
        out.update(previousClose=baseline, baselineDate=q["baselineDate"], change=delta, changePercent=pct)
    return out


def history_body(h, symbol):
    identity(h, symbol)
    check(not h.get("invalidateQuote") and not h.get("error"))
    expected = {"symbol": symbol, **HISTORY}
    check(all(h[k] == v for k, v in expected.items()))
    check(h["coverageStatus"] in ("provider", "cached") and h.get("refreshError") is None)
    check(h["isPartial"] is False and h["historyIntegrityPending"] is False)
    check(h["historyPendingTradingDates"] == [] and not h.get("displayMaskedDays")
          and not h.get("displayUnverifiedCalendarWindow") and not h.get("displayMaskAll"))
    day = date(h["tradingDate"])
    affected = h["historyAffectedTradingDates"]
    check(isinstance(affected, list) and len(affected) <= 720 and day not in affected)
    out = {**expected, "tradingDate": day, "coverageStatus": h["coverageStatus"], "refreshError": None,
           "historyPendingTradingDates": [], "historyAffectedTradingDates": [date(d) for d in affected],
           "historyIntegrityAt": h.get("historyIntegrityAt")}
    for k in ("isPartial", "isCached", "historyIntegrityPending", "postCloseReconciled", "sparse"):
        check(type(h[k]) is bool)
        out[k] = h[k]
    clocks = ("requestedStart", "requestedEnd", "fetchedThrough", "asOf")
    start, end, fetched, seen = (stamp(h[k]) for k in clocks)
    check(start < fetched <= end and start < seen <= dt.datetime.now(dt.timezone.utc))
    if out["historyIntegrityAt"] is not None:
        check(stamp(out["historyIntegrityAt"]) <= seen)
    out.update({k: h[k] for k in clocks})
    cal = h["regularCalendar"]
    identity(cal, symbol)
    check(cal["timeZone"] == NY.key and isinstance(cal["sessions"], list) and len(cal["sessions"]) == 1)
    session = cal["sessions"][0]
    identity(session, symbol)
    close = stamp(session["closesAt"])
    check(start == stamp(session["opensAt"]) and end <= close)
    check(ny_day(start) == day == ny_day(close) == session["tradingDate"])
    check(not (start.second or start.microsecond or close.second or close.microsecond))
    check(not out["postCloseReconciled"] or end == close)
    out["regularCalendar"] = {"timeZone": NY.key, "sessions": [
        {k: session[k] for k in ("tradingDate", "opensAt", "closesAt")}]}

    check(isinstance(h["bars"], list) and len(h["bars"]) <= 720)
    bars, times, previous = [], set(), None
    for row in h["bars"]:
        identity(row, symbol)
        check(not row.get("invalidateQuote") and row.get("tradeUpdate") in (None, "corrected"))
        check(row.get("timeframe", "1Min") == "1Min" and row.get("provisional", False) is False)
        time = stamp(row["time"])
        check(start <= time < end and not (time.second or time.microsecond))
        check(previous is None or time > previous)
        previous = time
        times.add(time)
        bar = {k: price(row[k]) for k in ("open", "high", "low", "close")}
        check(bar["low"] <= min(bar["open"], bar["close"]) <= max(bar["open"], bar["close"]) <= bar["high"])
        bars.append(dict(bar, time=row["time"], volume=integer(row["volume"])))
    out["bars"] = bars
    return out, times, seen, fetched


def history(h, symbol):
    out, times, seen, fetched = history_body(h, symbol)
    proof = h["regularBarEvidence"]
    identity(proof, symbol)

    # Validate both lists against the unfiltered source before removing any row.
    check(stamp(proof["asOf"]) == seen)
    evidence = {"asOf": proof["asOf"]}
    for k in ("verifiedTimes", "conflictingTimes"):
        values = proof[k]
        check(isinstance(values, list) and len(values) <= len(times))
        previous = None
        for raw in values:
            t = stamp(raw)
            check(t in times and t < min(seen, fetched) and (previous is None or previous < t))
            times.remove(t)
            previous = t
        evidence[k] = values
    # A public file contains no OHLCV for a conflict, unverified row or
    # still-forming minute. Proof timestamps must describe exactly its bars.
    through = min(seen, fetched)
    verified = [t for t in evidence["verifiedTimes"] if stamp(t) + dt.timedelta(minutes=1) <= through]
    check(verified or not out["bars"])
    keep = set(map(stamp, verified))
    if len(keep) != len(out["bars"]):
        out["bars"] = [b for b in out["bars"] if stamp(b["time"]) in keep]
        out["sparse"] = True
    evidence.update(verifiedTimes=verified, conflictingTimes=[])
    out["regularBarEvidence"] = evidence
    return out


def project(fn, row, symbol):
    try:
        return fn(row, symbol)
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def get_history(symbol):
    return read_api("stocks/" + symbol + "/bars?range=1D")


def previous(folder, symbol):
    # Never copy a directory entry verbatim, even from a previous release.
    if folder is None:
        return {}
    path = folder / (symbol + ".json")
    try:
        check(not path.is_symlink() and path.is_file() and path.stat().st_size <= MAX_BYTES)
        saved = json.loads(path.read_bytes().decode("utf8"), object_pairs_hook=unique)
        check(isinstance(saved, dict) and type(saved["version"]) is int
              and saved["version"] == 1 and saved["symbol"] == symbol)
        generated = stamp(saved["generatedAt"])
        check(generated <= dt.datetime.now(dt.timezone.utc))
        out = {"generatedAt": saved["generatedAt"]}
        for key, fn, clock in (("quote", quote, "receivedAt"), ("history", history, "asOf")):
            row = project(fn, saved.get(key), symbol)
            # An unsafe persisted row must not become a reusable prior by
            # dropping its unsafe fields or filtering out a previous conflict.
            if row and row == saved[key] and stamp(row[clock]) <= generated:
                out[key] = row
        return out
    except (KeyError, TypeError, OSError, ValueError, OverflowError, RecursionError):
        return {}


def same_reconciled_read(raw, symbol, prior):
    # The installed service can evict a proof while retaining that exact
    # post-close read. Reuse only the entire previously verified history,
    # never manufacture a new observation or attach its proof to new bars.
    if not prior or "regularBarEvidence" in raw:
        return False
    parsed = project(history_body, raw, symbol)
    if not parsed:
        return False
    body, _, seen, fetched = parsed
    proof = prior["regularBarEvidence"]
    if (not body["postCloseReconciled"] or not body["isCached"] or body["coverageStatus"] != "cached"
            or body["fetchedThrough"] != body["requestedEnd"] or seen < fetched or not body["bars"]
            or len(proof["verifiedTimes"]) != len(body["bars"]) or proof["conflictingTimes"]):
        return False
    return all(prior[k] == v for k, v in body.items() if k not in ("isCached", "coverageStatus"))


def save(target, payload):
    data = json.dumps(payload, allow_nan=False, separators=(",", ":")) + "\n"
    with NamedTemporaryFile("w", encoding="ascii", dir=target.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(data)
            f.close()
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)


def withdrawn(raw, symbol):
    """A positive removal signal can authorize publication even in an otherwise failed batch."""
    if not raw or raw.get("symbol") != symbol:
        return False
    try:
        identity(raw, symbol)
    except ValueError:
        return False
    evidence = raw.get("regularBarEvidence")
    affected = raw.get("historyAffectedTradingDates")
    return (raw.get("invalidateQuote") is True or raw.get("tradeUpdate") in ("canceled", "incorrect")
            or raw.get("historyIntegrityPending") is True or bool(raw.get("historyPendingTradingDates"))
            or isinstance(affected, list) and raw.get("tradingDate") in affected
            or raw.get("error") in ("trade_canceled", "trade_incorrect", "invalidated_trade_repeated")
            or isinstance(evidence, dict) and bool(evidence.get("conflictingTimes")))


def retryable(raw, symbol):
    if raw is None:  # connection failure, throttled request or temporary server failure
        return True
    errors = [raw[k] for k in ("error", "refreshError") if raw.get(k) is not None]
    if not errors or not all(error in TRANSIENT for error in errors):
        return False
    try:
        identity(raw, symbol)
    except ValueError:
        return False
    return not (withdrawn(raw, symbol) or raw.get("historyAffectedTradingDates")
                or raw.get("historyIntegrityAt") or raw.get("displayMaskAll")
                or raw.get("displayMaskedDays") or raw.get("tradeUpdate") or raw.get("quoteRevision")
                or raw.get("quoteIntegrity") not in (None, "verified"))


def regressed_quote(q, old):
    new_rev, old_rev = q.get("quoteRevision", 0), old.get("quoteRevision", 0)
    # A verified higher revision may legitimately replace a cancelled print
    # with an older trade. An ordinary delayed read cannot do that.
    return new_rev < old_rev or (new_rev == old_rev and stamp(q["eventTime"]) < stamp(old["eventTime"]))


def regressed_history(h, old):
    if h["tradingDate"] != old["tradingDate"]:
        return h["tradingDate"] < old["tradingDate"]
    return (stamp(h["asOf"]) < stamp(old["asOf"])
            or stamp(h["fetchedThrough"]) < stamp(old["fetchedThrough"])
            or old["postCloseReconciled"] and not h["postCloseReconciled"])


def read_quotes(symbols):
    batch = read_api("quotes?symbols=" + ",".join(symbols))
    items = (batch or {}).get("items")
    quotes = {}
    cancellations = set()
    if isinstance(items, list):
        for row in items:
            symbol = row.get("symbol") if isinstance(row, dict) else None
            if symbol in symbols:
                if withdrawn(row, symbol):
                    cancellations.add(symbol)
                quotes[symbol] = {} if symbol in quotes or batch.get("error") else row
    return batch, quotes, cancellations


def needs_recheck(raw, symbol, item):
    if not raw or not item or not project(quote, item, symbol):
        return False
    if withdrawn(raw, symbol):
        return True
    notice = raw.get("historyIntegrityAt")
    if notice is None:
        return False
    try:
        return stamp(notice) >= stamp(item["receivedAt"])
    except ValueError:
        return True


def export(folder, prior=None):
    check(folder.is_dir() and not folder.is_symlink())
    if prior is not None:
        check(prior.is_dir() and not prior.is_symlink())
    # A quote lookup can register a cancellation before history is read.
    batch, quotes, cancellations = read_quotes(SYMBOLS)
    with ThreadPoolExecutor(max_workers=4) as pool:
        reads = dict(zip(SYMBOLS, pool.map(get_history, SYMBOLS)))
    # A later history notice can also invalidate the first quote. Confirm
    # only affected symbols. A different, still-valid trade may keep its
    # earlier receivedAt. A failed confirmation must never restore old data.
    affected = [s for s in SYMBOLS if s not in cancellations and needs_recheck(reads[s], s, quotes.get(s))]
    if affected:
        _, confirmed, withdrawn_again = read_quotes(affected)
        cancellations.update(withdrawn_again)
        for s in affected:
            value = confirmed.get(s)
            quotes[s] = value if project(quote, value, s) and s not in cancellations else {}
            if not quotes[s]:
                cancellations.add(s)
    generated = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    report = dict(version=1, generatedAt=generated, quotes=0, histories=0,
                  missingQuotes=[], missingHistories=[], blockedQuotes=[], blockedHistories=[],
                  reusedQuotes=[], reusedHistories=[], unverifiedHistories=[],
                  retryQuotes=[], retryHistories=[], regressedQuotes=[], regressedHistories=[])
    output = {}
    publishable = False
    for symbol, raw in reads.items():
        old = previous(prior, symbol)
        oq, oh = old.get("quote"), old.get("history")
        item = quotes.get(symbol, None if retryable(batch, symbol) else {})
        q, h = project(quote, item, symbol), project(history, raw, symbol)
        cancelled = symbol in cancellations
        if cancelled:
            q = None
        removed = cancelled or withdrawn(raw, symbol)
        # A prior null is a withdrawal boundary, not an invitation to replay
        # an older successful cache entry after a subsequent reconnect.
        if q and old and not oq and stamp(q["receivedAt"]) <= stamp(old["generatedAt"]):
            q = None
        if h and old and not oh and stamp(h["asOf"]) <= stamp(old["generatedAt"]):
            h = None
        revision = (item or {}).get("quoteRevision", 0)
        correction = ((item or {}).get("tradeUpdate") == "corrected"
                      or type(revision) is int and revision > (oq or {}).get("quoteRevision", 0))
        blocked_history = cancelled or correction and (
            not q or not h or h["tradingDate"] == q["tradingDate"] and stamp(h["asOf"]) <= stamp(q["receivedAt"]))
        if blocked_history:
            h = None
        publishable |= bool(q or h or removed)
        # Keep all original timestamps and flags. A retry is left to the
        # next scheduled run, never an immediate burst after HTTP 429.
        if retryable(item, symbol):
            report["retryQuotes"].append(symbol)
            if oq and not removed:
                q = oq
        elif q and oq and regressed_quote(q, oq):
            report["regressedQuotes"].append(symbol)
            q = None if removed else oq
        elif q is None:
            report["blockedQuotes"].append(symbol)
        if blocked_history:
            report["blockedHistories"].append(symbol)
        elif retryable(raw, symbol):
            report["retryHistories"].append(symbol)
            if oh and not removed:
                h = oh
        elif h and oh and regressed_history(h, oh):
            report["regressedHistories"].append(symbol)
            h = None if removed or correction or h.get("historyIntegrityAt") else oh
        elif h is None:
            if (raw and "regularBarEvidence" not in raw and not removed
                    and symbol not in report["blockedQuotes"] and project(history_body, raw, symbol)):
                if same_reconciled_read(raw, symbol, oh):
                    h = oh
                else:
                    report["unverifiedHistories"].append(symbol)
            else:
                report["blockedHistories"].append(symbol)
        for key, row, channel, last in (("quotes", q, "Quotes", oq), ("histories", h, "Histories", oh)):
            if row is None:
                report["missing" + channel].append(symbol)
            else:
                report[key] += 1
                if row is last:
                    report["reused" + channel].append(symbol)
        unchanged = q == oq and h == oh
        at = old.get("generatedAt", generated) if unchanged else generated
        output[symbol] = dict(version=1, symbol=symbol, generatedAt=at, quote=q, history=h)

    # A batch of malformed JSON, access errors, or timeouts has no authority
    # to clear the entire feed. Explicit corrections must still go through.
    report["outage"] = not publishable
    if publishable:
        for symbol, obj in output.items():
            save(folder / (symbol + ".json"), obj)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--prior", type=Path)
    args = parser.parse_args()
    try:
        summary = export(args.folder, args.prior)
    except (OSError, ValueError):
        parser.exit(1, "Unable to write stock feed. Check the destination directory.\n")
    print(json.dumps(summary, separators=(",", ":")))
    return 1 if summary["outage"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
