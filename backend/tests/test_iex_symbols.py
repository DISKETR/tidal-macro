"""QA-011. Explicitly mislabeled upstream rows must not enter IEX history."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

import httpx

from backend.config import Settings
from backend.history_service import History
from backend.market import instant, quote, sessions
from backend.providers import Providers
from backend.realtime import Hub
from backend.storage import Store


NOW = instant("2026-12-18T14:40:44Z")
DAYS = [
    dict(date="2026-12-17", open="09:30", close="16:00"),
    dict(date="2026-12-18", open="09:30", close="16:00"),
]
TRADE = dict(x="V", i=1, t="2026-12-18T14:40:11Z", p=123)
BAD = dict(TRADE, S="TSLA", p=991)


def minute(n, price, **kw):
    return dict(
        t=f"2026-12-18T14:{n}:00Z", o=price, l=price - 1,
        h=price + 1, c=price, v=17, **kw
    )


class IexSymbols(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch("backend.providers.clock", return_value=NOW))
        self.enterContext(patch("backend.realtime.clock", return_value=NOW))
        path = Path(self.enterContext(TemporaryDirectory())) / "quotes.db"
        self.db = Store(path)
        self.addCleanup(self.db.close)
        self.snapshots = {}
        self.bars = []
        self.feed = Providers(
            Settings(path, key="test", secret="test"), httpx.MockTransport(self.respond)
        )
        self.addAsyncCleanup(self.feed.close)
        self.hub = Hub(self.feed, self.db, 3)
        self.addAsyncCleanup(self.hub.close)
        self.history = History(self.db, self.feed, lambda: NOW)
        self.addAsyncCleanup(self.history.close)

    def respond(self, request):
        endpoint = request.url.path.split("/")[-1]
        if endpoint == "calendar":
            return httpx.Response(200, json=DAYS)
        if endpoint == "snapshots":
            return httpx.Response(200, json=self.snapshots)
        if endpoint == "bars":
            return httpx.Response(200, json={"bars": {"NVDA": self.bars}})
        raise AssertionError("Unexpected offline request")

    async def test_conflict_isolated_from_other_tickers_and_rejections(self):
        self.snapshots = {
            "NVDA": dict(latestTrade=BAD),
            "MU": dict(latestTrade=dict(BAD, u="canceled")),
            "ABC": dict(latestTrade=TRADE),
            "XYZ": dict(latestTrade=dict(TRADE, S="XYZ")),
        }
        rows = await self.feed.snapshots(list(self.snapshots))
        self.assertEqual(set(rows), {"ABC", "XYZ"})
        self.assertNotIn("MU", rows.rejected)
        item, = await self.hub.snapshots(["NVDA"])
        self.assertNotIn("price", item)
        self.hub.flush()
        self.assertIsNone(self.db.quote("NVDA"))

    async def test_wrong_name_does_not_supply_baseline_or_daily_values(self):
        cal = sessions(DAYS)
        other_day = dict(t="2026-12-17T05:00:00Z", c=990, S="TSLA")
        other_today = dict(t="2026-12-18T05:00:00Z", o=991, v=95, symbol="TSLA")
        row = quote("NVDA", TRADE, other_day, other_today, cal, NOW)
        self.assertEqual(row["price"], 123)
        for key in ("previousClose", "baselineDate", "change", "open", "volume"):
            self.assertIsNone(row[key])
        for invalid in [BAD, dict(TRADE, S=None), dict(TRADE, symbol="TSLA")]:
            self.assertIsNone(quote("NVDA", invalid, {}, {}, cal, NOW))

    async def test_mixed_history_keeps_only_matching_or_unlabeled_rows_and_proof(self):
        self.bars = [
            minute(36, 122), minute(37, 991, S="TSLA"), minute(38, 123, S="NVDA"),
            minute(39, 992, S="NVDA", symbol="MU"),
        ]
        response = await self.history.get("NVDA", "1D")
        rows = response["bars"]
        self.assertEqual([b["close"] for b in rows], [122, 123])
        self.assertEqual(
            response["regularBarEvidence"]["verifiedTimes"], [b["time"] for b in rows]
        )
        saved = self.db.db.execute(
            "SELECT count(*) FROM market_bars WHERE symbol='NVDA'"
        ).fetchone()[0]
        self.assertEqual(saved, 2)
