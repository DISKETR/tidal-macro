"""Offline source, evidence, redaction and transport tests for the public stock feed."""
import copy
from email.message import Message
import importlib.util
import json
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("export_stock_feed", ROOT / "scripts/export-stock-feed.py")
feed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feed)
OPEN = "2025-06-02T13:30:00.000000Z"
SECOND = "2025-06-02T13:31:00.000000Z"
CLOSE = "2025-06-02T20:00:00.000000Z"
READ = "2025-06-02T20:21:00.250001Z"
DAY = "2025-06-02"


def quote(symbol="NVDA"):
    return dict(symbol=symbol, source="alpaca", feed="iex", currency="USD", session="regular",
                price=103, previousClose=100, baselineDate="2025-05-30", tradingDate=DAY,
                open=101, high=104, low=99, volume=100, isMock=False, isStale=False,
                isCached=True, venueCode="V", eventTime=SECOND, receivedAt=READ)


def history(symbol="NVDA"):
    bars = [dict(time=t, open=101, high=104, low=99, close=103, volume=10) for t in (OPEN, SECOND)]
    session = dict(tradingDate=DAY, opensAt=OPEN, closesAt=CLOSE)
    return dict(symbol=symbol, source="alpaca", feed="iex", timeframe="1Min", range="1D",
                adjustment="raw", sessionFilter="regular", tradingDate=DAY, requestedStart=OPEN,
                requestedEnd=CLOSE, fetchedThrough=CLOSE, asOf=READ, bars=bars,
                regularCalendar=dict(timeZone="America/New_York", sessions=[session]),
                regularBarEvidence=dict(asOf=READ, verifiedTimes=[OPEN, SECOND], conflictingTimes=[]),
                coverageStatus="cached", refreshError=None, isCached=True, isPartial=False,
                historyIntegrityPending=False, historyIntegrityAt=None, sparse=True,
                historyAffectedTradingDates=[], historyPendingTradingDates=[], postCloseReconciled=True)


class ExportStockFeed(unittest.TestCase):
    def test_static_universe_matches_us_directory(self):
        source = (ROOT / "ui/stockDirectory.js").read_text(encoding="utf8")
        listing = source.split("STOCK_CODES=Object.freeze([", 1)[1].split("])", 1)[0]
        codes = re.findall(r"'([^']+)'", listing)
        self.assertEqual(len(set(feed.SYMBOLS)), 29)
        self.assertEqual(list(feed.SYMBOLS), [s for s in codes if s != "000660.KS"])

    def test_projects_every_level_and_keeps_original_proof(self):
        q, h = quote(), history()
        for obj in (q, h, h["regularCalendar"], h["regularCalendar"]["sessions"][0],
                    h["regularBarEvidence"], h["bars"][0]):
            obj["extra"] = {"private": "do-not-publish"}
        q.update(name="do-not-publish", sessionQuotes={"data": "do-not-publish"},
                 changePercent="do-not-publish", tradeId=123, tradeExchange="V")
        projected = feed.quote(q, "NVDA")
        self.assertEqual(projected["changePercent"], 3)
        self.assertNotIn("tradeId", projected)
        self.assertNotIn("tradeExchange", projected)
        self.assertNotIn("do-not-publish", json.dumps(projected))
        self.assertEqual(feed.history(h, "NVDA"), history())
        q.pop("venueCode")
        q.pop("tradeExchange")
        q.pop("baselineDate")
        q.pop("volume")
        projected = feed.quote(q, "NVDA")
        self.assertNotIn("venueCode", projected)
        for key in ("baselineDate", "previousClose", "change", "changePercent", "volume"):
            self.assertIsNone(projected[key])

    def test_denies_cross_symbol_source_and_venue_before_projection(self):
        for change in (dict(feed="sip"), dict(source="alternate"), dict(S="OTHER"),
                       dict(symbol="AAPL"), dict(venueCode=None), dict(x="P"), dict(tradeExchange="P"),
                       dict(isMock=True), dict(adjustment="all"), dict(currency="EUR")):
            with self.subTest(change=change):
                self.assertIsNone(feed.project(feed.quote, {**quote(), **change}, "NVDA"))
                self.assertIsNone(feed.project(feed.history, {**history(), **change}, "NVDA"))
                h = history()
                h["bars"][1].update(change)
                self.assertIsNone(feed.project(feed.history, h, "NVDA"))
        self.assertIsNone(feed.project(feed.quote, quote("OTHER"), "OTHER"))

    def test_denies_invalidated_and_malformed_quotes(self):
        for change in (dict(eventTime="untrusted"), dict(tradingDate="2025-02-30"),
                       dict(isMock=0), dict(price=True), dict(volume=-1), dict(price=float("nan")),
                       dict(session="untrusted"), dict(error="untrusted"), dict(unavailable=True),
                       dict(invalidateQuote=True), dict(quoteRevision=1), dict(tradeUpdate="canceled"),
                       dict(sessionFeed="sip"), dict(baselineDate=DAY), dict(receivedAt=OPEN)):
            with self.subTest(change=change):
                self.assertIsNone(feed.project(feed.quote, {**quote(), **change}, "NVDA"))
        q = {**quote(), "quoteRevision": 2, "quoteIntegrity": "verified", "tradeUpdate": "corrected"}
        self.assertEqual(feed.quote(q, "NVDA")["quoteRevision"], 2)

    def test_never_reconstructs_missing_or_invalid_evidence(self):
        h = history()
        for change in (dict(regularCalendar=None), dict(regularBarEvidence=None), dict(isPartial=True),
                       dict(refreshError="untrusted"), dict(coverageStatus="stale_calendar"),
                       dict(historyPendingTradingDates=[DAY]), dict(historyAffectedTradingDates=[DAY]),
                       dict(historyIntegrityPending=True), dict(displayMaskedDays=[DAY]),
                       dict(requestedStart=SECOND), dict(timeframe="1Day"), dict(range="1W"),
                       dict(bars=h["bars"][::-1]), dict(fetchedThrough=OPEN),
                       dict(sessionFilter="provider_bar"), dict(historyIntegrityAt="untrusted")):
            with self.subTest(change=change):
                self.assertIsNone(feed.project(feed.history, {**h, **change}, "NVDA"))
        for change in (dict(asOf=OPEN), dict(verifiedTimes=[]), dict(conflictingTimes=[OPEN]),
                       dict(verifiedTimes=[OPEN, OPEN]), dict(verifiedTimes=[SECOND, OPEN]),
                       dict(verifiedTimes=[CLOSE]), dict(verifiedTimes=["untrusted"])):
            broken = copy.deepcopy(h)
            broken["regularBarEvidence"].update(change)
            self.assertIsNone(feed.project(feed.history, broken, "NVDA"))
        for change in (dict(open=0), dict(high=101), dict(close=float("inf")), dict(volume=True),
                       dict(provisional=True), dict(volume=1.5), dict(time=SECOND)):
            broken = copy.deepcopy(h)
            broken["bars"][0].update(change)
            self.assertIsNone(feed.project(feed.history, broken, "NVDA"))

    def test_only_forming_first_minute_does_not_disable_valid_quote(self):
        h = history()
        h.update(requestedEnd="2025-06-02T13:30:56Z", fetchedThrough="2025-06-02T13:30:56Z",
                 postCloseReconciled=False, bars=h["bars"][:1])
        h["regularBarEvidence"]["verifiedTimes"] = [OPEN]
        self.assertIsNone(feed.project(feed.history, h, "NVDA"))
        self.assertIsNotNone(feed.project(feed.quote, quote(), "NVDA"))
        h.update(requestedEnd=SECOND, fetchedThrough=SECOND)
        self.assertEqual(feed.history(h, "NVDA"), h)

    def test_export_fixed_paths_duplicate_quotes_missing_evidence_and_no_spill(self):
        paths = []

        def api(path):
            paths.append(path)
            if path.startswith("quotes?"):
                return {"items": [quote(s) for s in (*feed.SYMBOLS, "RAM", "../outside", "000660.KS")]}
            s = path.split("/")[1]
            h = history(s)
            if s in feed.SYMBOLS[:5]:
                del h["regularBarEvidence"]
            return h

        with tempfile.TemporaryDirectory() as tmp, patch.object(feed, "read_api", side_effect=api):
            out = Path(tmp)
            report = feed.export(out)
            self.assertEqual(report["missingQuotes"], ["RAM"])
            self.assertEqual(report["missingHistories"], list(feed.SYMBOLS[:5]))
            self.assertEqual(report["unverifiedHistories"], list(feed.SYMBOLS[:5]))
            self.assertEqual(report["blockedHistories"], [])
            self.assertEqual(report["blockedQuotes"], ["RAM"])
            self.assertEqual((report["quotes"], report["histories"]), (28, 24))
            self.assertEqual({p.name for p in out.iterdir()}, {s + ".json" for s in feed.SYMBOLS})
            self.assertCountEqual(paths, ["quotes?symbols=" + ",".join(feed.SYMBOLS)]
                                  + [f"stocks/{s}/bars?range=1D" for s in feed.SYMBOLS])
            for path in out.iterdir():
                s = path.stem
                payload = json.loads(path.read_bytes())
                self.assertEqual(set(payload), {"version", "generatedAt", "symbol", "quote", "history"})
                self.assertEqual((payload["version"], payload["symbol"]), (1, s))
                self.assertEqual(payload["generatedAt"], report["generatedAt"])
                self.assertEqual(payload["quote"] is None, s == "RAM")
                self.assertEqual(payload["history"], None if s in feed.SYMBOLS[:5] else history(s))
                if payload["quote"]:
                    self.assertEqual(payload["quote"]["symbol"], s)

    def test_reuses_only_identical_post_close_read_on_evidence_eviction(self):
        old = history()
        old.update(coverageStatus="provider", isCached=False)
        old["regularBarEvidence"].update(verifiedTimes=[OPEN, SECOND], conflictingTimes=[])
        now = history()
        del now["regularBarEvidence"]
        self.assertTrue(feed.same_reconciled_read(now, "NVDA", old))
        variants = [dict(postCloseReconciled=False), dict(isCached=False), dict(symbol="AAPL"),
                    dict(asOf="2025-06-02T21:00:00Z"), dict(historyIntegrityPending=True),
                    dict(historyIntegrityAt=OPEN), dict(historyAffectedTradingDates=[DAY]),
                    dict(regularBarEvidence=None), dict(regularBarEvidence={"asOf": READ}),
                    dict(fetchedThrough=SECOND), dict(coverageStatus="provider"), dict(isPartial=True)]
        for changed in variants:
            with self.subTest(changed=changed):
                self.assertFalse(feed.same_reconciled_read({**now, **changed}, "NVDA", old))
        conflicting = history()
        conflicting["regularBarEvidence"].update(verifiedTimes=[OPEN], conflictingTimes=[SECOND])
        self.assertFalse(feed.same_reconciled_read(now, "NVDA", conflicting))
        for k in ("open", "high", "low", "close", "volume"):
            different = copy.deepcopy(now)
            different["bars"][0][k] += 1
            self.assertFalse(feed.same_reconciled_read(different, "NVDA", old))

    def test_prior_file_revalidated_and_never_used_on_withdrawal(self):
        def snapshot(s):
            doc = history(s)
            doc["regularBarEvidence"].update(verifiedTimes=[OPEN, SECOND], conflictingTimes=[])
            return doc

        def api(path):
            if path.startswith("quotes?"):
                return {"items": [quote(s) for s in feed.SYMBOLS]}
            return snapshot(path.split("/")[1])

        def evicted(path):
            data = api(path)
            if "bars" in data:
                data.pop("regularBarEvidence")
            return data

        def withdrawn(path):
            if path.startswith("quotes?"):
                return {"items": [dict(symbol=s, invalidateQuote=True) for s in feed.SYMBOLS]}
            return {**evicted(path), "historyIntegrityPending": True}

        with tempfile.TemporaryDirectory() as tmp:
            before = Path(tmp) / "prior"
            after = Path(tmp) / "current"
            before.mkdir()
            after.mkdir()
            with patch.object(feed, "read_api", side_effect=api):
                feed.export(before)
            original = (before / "NVDA.json").read_bytes()
            for s in ("AAPL", "MU", "RAM"):
                path = before / (s + ".json")
                data = json.loads(path.read_bytes())
                if s == "AAPL":
                    data["history"]["symbol"] = "MU"
                if s == "MU":
                    data["history"]["feed"] = "sip"
                if s == "RAM":
                    data["history"]["bars"][0]["other"] = "do-not-publish"
                path.write_text(json.dumps(data))
            with patch.object(feed, "read_api", side_effect=evicted):
                result = feed.export(after, before)
                self.assertEqual((after / "NVDA.json").read_bytes(), original)
                self.assertEqual(result["missingHistories"], ["AAPL", "MU", "RAM"])
                self.assertEqual(len(result["reusedHistories"]), 26)
                self.assertNotIn("do-not-publish", (after / "RAM.json").read_text())
            with patch.object(feed, "read_api", side_effect=withdrawn):
                result = feed.export(after, before)
                self.assertFalse(result["outage"])
                self.assertEqual(result["blockedQuotes"], list(feed.SYMBOLS))
                self.assertEqual(result["blockedHistories"], list(feed.SYMBOLS))
                row = json.loads((after / "NVDA.json").read_bytes())
                self.assertIsNone(row["quote"])
                self.assertIsNone(row["history"])

    def test_filters_unproven_conflicting_and_unelapsed_prices_before_publication(self):
        h = history()
        h["regularBarEvidence"].update(verifiedTimes=[OPEN], conflictingTimes=[SECOND])
        h["bars"][1].update(high=999, close=999)
        for conflicts in ([SECOND], []):
            h["regularBarEvidence"]["conflictingTimes"] = conflicts
            checked = feed.history(h, "NVDA")
            self.assertEqual(checked["bars"], h["bars"][:1])
            self.assertNotIn("999", json.dumps(checked))
            self.assertEqual(checked["regularBarEvidence"],
                             dict(asOf=READ, verifiedTimes=[OPEN], conflictingTimes=[]))
            self.assertEqual(feed.history(checked, "NVDA"), checked)
        h["regularBarEvidence"]["verifiedTimes"] = [OPEN, SECOND]
        h.update(requestedEnd="2025-06-02T13:31:30Z", fetchedThrough="2025-06-02T13:31:30Z",
                 postCloseReconciled=False)
        self.assertEqual(feed.history(h, "NVDA")["bars"], h["bars"][:1])
        h.update(requestedEnd="2025-06-02T13:32:00Z", fetchedThrough="2025-06-02T13:32:00Z")
        self.assertEqual(feed.history(h, "NVDA")["bars"], h["bars"])

    def run_export(self, now, batch, histories, prior=None):
        folder = Path(now)
        folder.mkdir()
        calls = []

        def read(path):
            calls.append(path)
            if path.startswith("quotes?"):
                return batch
            s = path.split("/")[1]
            return histories.get(s, history(s))

        with patch.object(feed, "read_api", side_effect=read):
            report = feed.export(folder, prior)
        self.assertTrue(calls[0].startswith("quotes?"))
        self.assertEqual(len(calls), 30)
        rows = {p.stem: json.loads(p.read_bytes()) for p in folder.iterdir()}
        return report, rows

    def test_partial_throttle_and_history_timeout_preserve_exact_prior_not_denials(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            batch = {"items": [quote(s) for s in feed.SYMBOLS]}
            prior = root / "prior"
            _, old = self.run_export(prior, batch, {})
            result, rows = self.run_export(root / "after", None, {
                "NVDA": None, "AMD": {"error": "provider_auth"}, "MU": {"error": "feed_not_entitled"},
                "TSLA": {"error": "provider_rate_limit"}, "RAM": {"error": "provider_unavailable"},
            }, prior)
            self.assertFalse(result["outage"])
            self.assertEqual(result["retryQuotes"], list(feed.SYMBOLS))
            self.assertCountEqual(result["retryHistories"], ["NVDA", "TSLA", "RAM"])
            self.assertCountEqual(result["reusedHistories"], ["NVDA", "TSLA", "RAM"])
            self.assertEqual(rows["NVDA"], old["NVDA"])
            self.assertEqual(rows["TSLA"], old["TSLA"])
            self.assertIsNone(rows["AMD"]["history"])
            self.assertIsNone(rows["MU"]["history"])
            self.assertEqual(rows["MU"]["quote"], old["MU"]["quote"])
            denied, rows = self.run_export(root / "denied", {"error": "provider_auth"}, {}, prior)
            self.assertEqual(denied["blockedQuotes"], list(feed.SYMBOLS))
            self.assertIsNone(rows["NVDA"]["quote"])

    def test_cancellation_precedes_history_and_blocks_prior_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            batch = {"items": [quote(s) for s in feed.SYMBOLS]}
            prior = root / "prior"
            self.run_export(prior, batch, {})
            rejected = copy.deepcopy(batch)
            for q in rejected["items"]:
                if q["symbol"] == "NVDA":
                    q.update(error="trade_canceled", invalidateQuote=True)
                if q["symbol"] == "AMD":
                    q.update(tradeUpdate="corrected", quoteRevision=1, quoteIntegrity="verified")
                if q["symbol"] == "MU":
                    q.update(error="trade_canceled")
            rejected["items"].append(dict(symbol="RAM", invalidateQuote=True, error="trade_canceled"))
            report, rows = self.run_export(root / "rejected", rejected, {"MU": None}, prior)
            for symbol in ("NVDA", "AMD", "MU", "RAM"):
                self.assertIn(symbol, report["blockedHistories"])
                self.assertIsNone(rows[symbol]["history"])
            self.assertIsNone(rows["NVDA"]["quote"])
            self.assertIsNotNone(rows["AMD"]["quote"])
            self.assertIsNotNone(rows["TSLA"]["history"])
            _, replayed = self.run_export(root / "replayed", batch, {}, root / "rejected")
            self.assertIsNone(replayed["NVDA"]["quote"])
            self.assertIsNone(replayed["NVDA"]["history"])
            # A subsequent verified replacement must postdate the cancellation.
            feed.save(root / "rejected/NVDA.json", {**rows["NVDA"], "generatedAt": READ})
            q = next(q for q in batch["items"] if q["symbol"] == "NVDA")
            q.update(tradeUpdate="corrected", quoteRevision=2, quoteIntegrity="verified",
                     receivedAt="2025-06-02T20:22:00Z")
            h = history()
            h["asOf"] = h["regularBarEvidence"]["asOf"] = "2025-06-02T20:23:00Z"
            _, restored = self.run_export(root / "restored", batch, {"NVDA": h}, root / "rejected")
            self.assertIsNotNone(restored["NVDA"]["quote"])
            self.assertEqual(restored["NVDA"]["history"], h)

    def test_history_notice_after_quote_requires_targeted_confirmation(self):
        for replacement, price in [(None, None), ({"symbol": "MU", "invalidateQuote": True}, None),
                                   (dict(quote("MU"), price=102), 102)]:
            calls = []

            def read(path):
                calls.append(path)
                if path == "quotes?symbols=MU":
                    return {"items": [replacement]} if replacement else None
                if path.startswith("quotes?"):
                    return {"items": [quote(s) for s in feed.SYMBOLS]}
                symbol = path.split("/")[1]
                h = history(symbol)
                if symbol == "MU":
                    h.update(historyIntegrityPending=True, historyPendingTradingDates=[DAY],
                             historyIntegrityAt="2025-06-02T20:22:00Z")
                return h

            with tempfile.TemporaryDirectory() as tmp, patch.object(feed, "read_api", side_effect=read):
                feed.export(Path(tmp))
                row = json.loads((Path(tmp) / "MU.json").read_bytes())
                self.assertEqual(calls[-1], "quotes?symbols=MU")
                self.assertEqual(len(calls), 31)
                self.assertIsNone(row["history"])
                self.assertEqual((row["quote"] or {}).get("price"), price)
                self.assertEqual(json.loads((Path(tmp) / "NVDA.json").read_bytes())["quote"]["price"], 103)

    def test_mixed_withdrawal_and_total_temporary_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prior = root / "prior"
            batch = {"items": [quote(s) for s in feed.SYMBOLS]}
            _, old = self.run_export(prior, batch, {})
            batch["items"] = [dict(symbol=s, error="provider_rate_limit") for s in feed.SYMBOLS]
            batch["items"][0].update(error="trade_canceled", invalidateQuote=True)
            report, rows = self.run_export(root / "update", batch, dict.fromkeys(feed.SYMBOLS), prior)
            self.assertFalse(report["outage"])
            self.assertIsNone(rows["AAPL"]["quote"])
            self.assertIsNone(rows["AAPL"]["history"])
            self.assertEqual(rows["NVDA"], old["NVDA"])

    def test_no_usable_upstream_or_explicit_withdrawal_never_replaces_the_feed(self):
        with tempfile.TemporaryDirectory() as tmp:
            for i, bad in enumerate((None, {}, {"error": "forbidden"}, {"error": "provider_rate_limit"})):
                report, rows = self.run_export(Path(tmp) / str(i), bad, dict.fromkeys(feed.SYMBOLS, bad))
                self.assertTrue(report["outage"])
                self.assertEqual(rows, {})

    def test_http_failure_taxonomy(self):
        for status, body, retry in [(429, {}, True), (503, {"error": "provider_unavailable"}, True),
                                    (503, {"error": "feed_not_entitled"}, False),
                                    (503, {"error": "provider_auth"}, False),
                                    (503, {"error": "provider_rate_limit", "invalidateQuote": True}, False),
                                    (503, {"error": "invalid_history_row"}, False),
                                    (403, {}, False), (502, {}, True)]:
            with self.subTest(status=status, body=body), patch.object(feed.http.client, "HTTPConnection") as cls:
                response = cls.return_value.getresponse.return_value
                response.status = status
                response.headers = Message()
                response.headers["Content-Type"] = "application/json"
                response.read.return_value = json.dumps(body).encode()
                raw = feed.read_api("stocks/NVDA/bars?range=1D")
                self.assertEqual(feed.retryable(raw, "NVDA"), retry)
                cls.return_value.request.assert_called_once()

    def test_ordinary_regressions_cannot_replace_more_recent_observations(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            batch = {"items": [quote(s) for s in feed.SYMBOLS]}
            _, old = self.run_export(root / "prior", batch, {})
            batch["items"][0]["eventTime"] = OPEN
            h = history("AAPL")
            h["asOf"] = h["regularBarEvidence"]["asOf"] = "2025-06-02T20:20:00Z"
            report, rows = self.run_export(root / "new", batch, {"AAPL": h}, root / "prior")
            self.assertEqual(report["regressedQuotes"], ["AAPL"])
            self.assertEqual(report["regressedHistories"], ["AAPL"])
            self.assertEqual(rows["AAPL"], old["AAPL"])
            batch["items"][0].update(quoteRevision=1, quoteIntegrity="verified")
            _, records = self.run_export(root / "corrected", batch, {}, root / "prior")
            self.assertEqual(records["AAPL"]["quote"]["eventTime"], OPEN)
            self.assertIsNone(records["AAPL"]["history"])

    def test_outage_preserves_output(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(feed, "read_api", return_value=None):
            target = Path(tmp) / "AAPL.json"
            target.write_text("previous")
            result = feed.export(target.parent)
            self.assertEqual((result["quotes"], result["histories"]), (0, 0))
            self.assertEqual(target.read_text(), "previous")

    def test_transport_does_not_follow_redirect_or_accept_ambiguous_response(self):
        for status, content, data in [(302, "application/json", b'{"unsafe":1}'),
                                      (200, "text/html", b'{"unsafe":1}'),
                                      (200, "application/json", b'{"symbol":"OTHER","symbol":"NVDA"}'),
                                      (200, "application/json", b"x" * (feed.MAX_BYTES + 1)),
                                      (200, "application/json", b'{"ok":true}')]:
            with self.subTest(status=status, content=content), patch.object(feed.http.client, "HTTPConnection") as cls:
                conn = cls.return_value
                response = conn.getresponse.return_value
                response.status = status
                response.headers = Message()
                response.headers["Content-Type"] = content
                response.headers["Location"] = "https://example.invalid/"
                response.read.return_value = data
                result = feed.read_api("stocks/NVDA/bars?range=1D")
                self.assertEqual(result, {"ok": True} if b'"ok"' in data else {})
                cls.assert_called_once_with("127.0.0.1", 8765, timeout=15)
                conn.request.assert_called_once_with("GET", "/api/v1/stocks/NVDA/bars?range=1D",
                                                     headers={"Accept": "application/json"})
                conn.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
