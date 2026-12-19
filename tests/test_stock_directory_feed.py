"""Offline directory contract and sampling tests using the publisher's input validation."""
from copy import deepcopy
import datetime as dt
import importlib.util
import json
from pathlib import Path
import unittest


spec = importlib.util.spec_from_file_location("publish_fixtures", Path(__file__).with_name("test_publish_stock_feed.py"))
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)
pub, market = fixtures.pub, fixtures.fixture


def validated(stock):
    return pub.payload(json.dumps(stock).encode(), stock["symbol"])


class DirectoryTests(unittest.TestCase):
    def test_exact_schema_and_independent_null_channels(self):
        stocks = fixtures.batch()
        stocks["MU.json"]["history"] = None
        stocks["GOOG.json"]["quote"] = None
        stocks["TSLA.json"].update(quote=None, history=None)
        stocks = {name: validated(stock) for name, stock in stocks.items()}
        before = deepcopy(stocks)
        result = pub.directory(stocks)
        self.assertEqual(stocks, before)
        self.assertEqual(set(result), {"version", "rows"})
        self.assertIs(type(result["version"]), int)
        self.assertEqual(result["version"], 1)
        self.assertEqual(set(result["rows"]), set(pub.feed.SYMBOLS))
        self.assertEqual(len(result["rows"]), 29)
        for symbol, row in result["rows"].items():
            source = stocks[symbol + ".json"]
            expected = None if source["history"] is None else dict(
                tradingDate=market.DAY, asOf=market.READ, points=[[market.OPEN, 103], [market.SECOND, 103]])
            self.assertEqual(row, dict(generatedAt=source["generatedAt"], quote=source["quote"], history=expected))

    def test_empty_short_full_and_sparse_histories_keep_real_endpoints(self):
        stocks = fixtures.batch()
        source = stocks["AAPL.json"]
        history = source["history"]
        first = history["bars"][0]
        start = pub.feed.stamp(market.OPEN)
        for count, step in ((0, 1), (1, 1), (2, 1), (39, 1), (40, 1), (41, 1), (65, 5), (390, 1)):
            with self.subTest(count=count):
                times = [(start + dt.timedelta(minutes=i * step)).strftime("%Y-%m-%dT%H:%M:%SZ")
                         for i in range(count)]
                history["bars"] = [dict(first, time=t, close=100 + i / 100) for i, t in enumerate(times)]
                history["regularBarEvidence"]["verifiedTimes"] = times
                stocks["AAPL.json"] = validated(source)
                summary = pub.directory(stocks)["rows"]["AAPL"]["history"]
                if not count:
                    self.assertIsNone(summary)
                    continue
                pairs = [[b["time"], b["close"]] for b in history["bars"]]
                points = summary["points"]
                self.assertEqual(len(points), min(count, 40))
                self.assertEqual((points[0], points[-1]), (pairs[0], pairs[-1]))
                indices = [pairs.index(point) for point in points]
                self.assertEqual(indices, sorted(set(indices)))

    def test_unfinished_and_unverified_minutes_do_not_reach_directory(self):
        stocks = fixtures.batch()
        source = stocks["AAPL.json"]
        history = source["history"]
        history["postCloseReconciled"] = False
        history["requestedEnd"] = history["fetchedThrough"] = "2025-06-02T13:31:59.999999Z"
        for proof in ([market.OPEN, market.SECOND], [market.OPEN]):
            history["regularBarEvidence"]["verifiedTimes"] = proof
            with self.assertRaises(ValueError):
                validated(source)
            filtered = pub.feed.history(history, "AAPL")
            stocks["AAPL.json"] = validated(dict(source, history=filtered))
            summary = pub.directory(stocks)["rows"]["AAPL"]["history"]
            self.assertEqual(summary["points"], [[market.OPEN, 103]])

    def test_closed_universe_and_symbol_identity(self):
        stocks = fixtures.batch()
        with self.assertRaises(ValueError):
            pub.directory({**stocks, "OTHER.json": stocks["AAPL.json"]})
        with self.assertRaises(ValueError):
            pub.directory({**stocks, "MU.json": stocks["AAPL.json"]})
        del stocks["MU.json"]
        with self.assertRaises(ValueError):
            pub.directory(stocks)


if __name__ == "__main__":
    unittest.main()
