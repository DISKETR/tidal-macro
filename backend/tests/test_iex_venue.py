"""QA-001. Synthetic IEX ticks only, with a temporary SQLite quote cache."""

import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from backend.market import instant, quote, sessions
from backend.realtime import Hub
from backend.storage import Store

NOW = instant("2026-12-18T14:40:44Z")
CAL = sessions([{"date": "2026-12-18", "open": "09:30", "close": "16:00"}])
SYMBOL = "NVDA"


def tick(second, price, **fields):
    return dict(
        T="t", S=SYMBOL, i=second, p=price, t=f"2026-12-18T14:40:{second}Z", **fields
    )


def snapshot(row):
    return quote(SYMBOL, row, {}, {}, CAL, NOW)


class IexVenue(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("backend.realtime.clock", return_value=NOW))
        path = Path(self.enterContext(TemporaryDirectory())) / "quotes.db"
        self.db = Store(path)
        self.addCleanup(self.db.close)
        self.provider = SimpleNamespace(cal=CAL)
        self.hub = Hub(self.provider, self.db, 3)
        self.peer = self.hub.add()
        self.peer.queue.get_nowait()  # initial stream status
        self.peer.symbols = [SYMBOL]
        self.hub.confirmed = {SYMBOL}

    def test_conflicting_trade_never_reaches_stream_or_storage(self):
        for row in (tick(11, 122, x="V"), tick(22, 123, x="V"), tick(33, 999, x="P")):
            self.hub.trade(row)
        self.hub.flush()
        frames = []
        while not self.peer.queue.empty():
            frames.append(self.peer.queue.get_nowait())
        self.assertEqual(
            [(q["price"], q["venueCode"]) for q in frames], [(122, "V"), (123, "V")]
        )
        self.assertEqual(self.hub.get(SYMBOL)["price"], 123)
        self.assertEqual(self.db.quote(SYMBOL)["price"], 123)
        self.assertEqual(Hub(self.provider, self.db, 3).get(SYMBOL)["price"], 123)

    def test_explicit_invalid_venue_is_not_a_missing_field(self):
        for venue in ("P", None, "", False, "v", ["V"]):
            with self.subTest(venue=venue):
                row = tick(33, 999, x=venue)
                self.assertIsNone(snapshot(row))
                self.hub.trade(row)
                self.hub.flush()
                self.assertTrue(self.peer.queue.empty())
                self.assertIsNone(self.hub.get(SYMBOL))
                self.assertIsNone(self.db.quote(SYMBOL))

    def test_missing_venue_remains_compatible_without_claiming_venue_V(self):
        self.hub.trade(tick(11, 121, x="V"))
        self.assertEqual(self.peer.queue.get_nowait()["venueCode"], "V")
        row = tick(22, 122)
        rest = snapshot(row)
        self.assertEqual(rest["price"], 122)
        self.assertNotIn("venueCode", rest)
        self.hub.trade(row)
        self.hub.flush()
        pushed = self.peer.queue.get_nowait()
        self.assertEqual(pushed["price"], 122)
        self.assertNotIn("venueCode", pushed)
        self.assertIsNone(self.db.quote(SYMBOL).get("tradeExchange"))
        self.assertEqual(Hub(self.provider, self.db, 3).get(SYMBOL)["price"], 122)

    def test_invalid_preparsed_data_cannot_replace_valid_cache(self):
        good = snapshot(tick(22, 123, x="V"))
        self.hub.save(good)
        self.hub.flush()
        for fields in (
            {"tradeExchange": "P"},
            {"venueCode": "P"},
            {"tradeExchange": None},
            {"venueCode": None},
            {"tradeExchange": "P", "venueCode": None},
        ):
            with self.subTest(fields=fields):
                bad = {**snapshot(tick(33, 999, x="V")), **fields}
                self.hub.save(bad)
                self.hub.flush()
                self.db.write_quotes([bad])
                self.assertEqual(self.hub.get(SYMBOL)["price"], 123)
                self.assertEqual(self.db.quote(SYMBOL)["price"], 123)
                raw = self.db.db.execute(
                    "SELECT body FROM quotes WHERE symbol=?", (SYMBOL,)
                ).fetchone()[0]
                self.assertEqual(json.loads(raw)["price"], 123)

    def test_conflicting_rest_response_preserves_last_valid_stream_price(self):
        self.hub.trade(tick(22, 123, x="V"))
        bad = {**snapshot(tick(33, 999, x="V")), "tradeExchange": "P", "venueCode": None}
        self.provider.snapshots = AsyncMock(return_value={SYMBOL: bad})
        response, = asyncio.run(self.hub.snapshots([SYMBOL]))
        self.assertEqual(response["price"], 123)
        self.assertTrue(response["isCached"])
        self.assertTrue(response["isStale"])
        self.assertEqual(response["error"], "invalid_trade_venue")
        self.hub.flush()
        self.assertEqual(self.db.quote(SYMBOL)["price"], 123)

    def test_legacy_conflict_does_not_block_an_earlier_verified_trade(self):
        # Simulate a pre-fix row without running the new writer's validation.
        bad = {**snapshot(tick(33, 999, x="V")), "tradeExchange": "P", "venueCode": None}
        self.db.db.execute("INSERT INTO quotes VALUES(?,?)", (SYMBOL, json.dumps(bad)))
        self.hub.quotes[SYMBOL] = bad
        self.assertIsNone(self.db.quote(SYMBOL))
        self.assertIsNone(self.hub.get(SYMBOL))
        self.hub.trade(tick(22, 123, x="V"))
        self.hub.flush()
        self.assertEqual(self.hub.get(SYMBOL)["price"], 123)
        self.assertEqual(self.db.quote(SYMBOL)["price"], 123)
