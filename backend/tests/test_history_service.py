"""Private cache and scheduler tests; mock transports only."""

import asyncio
import datetime as dt
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import httpx
from backend.config import Settings
from backend.history_service import History, plan
from backend.market import NY, instant, iso, sessions
from backend.providers import Providers, Upstream
from backend.storage import Store

SAMPLE = [
    dict(date="2025-11-25", open="09:30", close="16:00"),
    dict(date="2025-11-26", open="09:30", close="16:00"),
    dict(date="2025-11-28", open="09:30", close="13:00"),
    dict(date="2025-12-01", open="09:30", close="16:00"),
]


def record(t, v=1):
    return {
        "time": iso(instant(t)),
        "open": 10,
        "high": 12,
        "low": 8,
        "close": 11,
        "volume": v,
    }


class Provider:
    def __init__(self):
        self.cal = sessions(SAMPLE)
        self.cal_span = None
        self.calls = []
        self.epoch = 0
        self.offline = False
        self.block = None

    async def calendar(self, now):
        if self.offline:
            raise Upstream("calendar_failed")
        self.cal_span = now.astimezone(NY).date()
        return self.cal

    async def history_bars(self, w, cal):
        self.calls.append(w)
        if self.block:
            await self.block.wait()
        if self.offline:
            raise Upstream("provider_rate_limit", 429)
        return [
            b
            for b in [
                record(w.start),
                *([record("2025-11-28T16:00:00Z", 5)] if self.epoch == 0 else []),
            ]
            if w.start <= b["time"] < w.end
        ]


class HistoryCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "watch"
        self.store = Store(self.path)
        self.at = instant("2025-11-28T16:30:00Z")
        self.p = Provider()
        self.h = History(self.store, self.p, lambda: self.at)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    async def test_scope_split_close_and_holiday(self):
        final = plan("MU", "1D", instant("2025-11-28T20:00:00Z"), self.p.cal)
        self.assertEqual(final.end, iso(instant("2025-11-28T18:00:00Z")))
        holiday = plan("MU", "1D", instant("2025-11-27T16:00:01Z"), self.p.cal)
        self.assertEqual(holiday.trading_day, "2025-11-26")
        pre = plan("MU", "1D", instant("2025-12-01T13:00:00Z"), self.p.cal)
        self.assertEqual(pre.trading_day, "2025-11-28")
        got = await self.h.get("MU", "1D")
        self.assertEqual(len(got["bars"]), 2)
        self.assertTrue(got["sparse"])
        self.assertFalse(got["isPartial"])
        for k in [
            replace(final, feed="sip").key,
            replace(final, adjustment="split").key,
            replace(final, session_filter="extended").key,
        ]:
            self.assertEqual(self.h.db.bars(k, final.start, final.end), [])

    async def test_restart_cache_partial_incremental_and_no_time_relabel(self):
        existing = await self.h.get("MU", "1D")
        self.store.replace(0, ["MU"])
        self.store.close()
        self.store = Store(self.path)
        self.p = Provider()
        self.p.offline = True
        self.h = History(self.store, self.p, lambda: self.at)
        self.assertEqual(self.store.watchlist()["symbols"], ["MU"])
        self.at = instant("2025-11-28T16:42:00Z")
        stale = await self.h.get("MU", "1D")
        self.assertEqual(stale["coverageStatus"], "cached_on_error")
        self.assertTrue(stale["isPartial"])
        self.assertEqual(stale["fetchedThrough"], existing["fetchedThrough"])
        self.assertEqual(stale["bars"], existing["bars"])
        self.assertEqual(len(self.p.calls), 1)
        self.p.offline = False
        self.at = instant("2025-11-28T16:43:01Z")
        fixed = await self.h.get("MU", "1D")
        self.assertEqual(self.p.calls[-1].start, iso(instant("2025-11-28T16:28:00Z")))
        self.assertFalse(fixed["isPartial"])
        self.p.offline = True
        self.at = instant("2025-12-01T16:43:01Z")
        old = await self.h.get("MU", "1D")
        self.assertEqual(old["coverageStatus"], "stale_calendar")
        self.assertEqual(old["tradingDate"], "2025-11-28")
        self.assertTrue(old["isPartial"])

    async def test_race_and_full_close_correction_only_after_grace(self):
        results = await asyncio.gather(*(self.h.get("MU", "1D") for _ in range(12)))
        self.assertEqual(len(self.p.calls), 1)
        self.assertEqual(results[1]["coverageStatus"], "cached")
        self.p.epoch = 1
        self.at = instant("2025-11-28T18:05:00Z")
        early = await self.h.get("MU", "1D")
        self.assertFalse(early["postCloseReconciled"])
        self.assertTrue(any(b["volume"] == 5 for b in early["bars"]))
        self.at = instant("2025-11-28T18:20:00Z")
        corrected = await self.h.get("MU", "1D")
        self.assertEqual(len(corrected["bars"]), 1)
        self.assertTrue(corrected["postCloseReconciled"])
        self.assertEqual(self.p.calls[-1].start, iso(instant("2025-11-28T14:30:00Z")))
        total = len(self.p.calls)
        await self.h.get("MU", "1D")
        self.assertEqual(len(self.p.calls), total)
        end = self.h.closed_observation("MU", {}, self.at)
        self.assertEqual(end["regularCloseBasis"], "iex_last_regular_minute")
        self.assertNotEqual(end["regularClosePriceTime"], end["regularCloseAsOf"])

    async def test_last_known_regular_trade_outweighs_older_uncorrected_bar(self):
        self.at = instant("2025-11-28T16:01:00Z")
        await self.h.get("MU", "1D")
        self.at = instant("2025-11-28T18:00:30Z")
        await self.h.calendar(self.at)
        q = dict(
            tradingDate="2025-11-28",
            session="regular",
            eventTime=iso(instant("2025-11-28T17:59:52Z")),
            price=100,
        )
        ref = self.h.closed_observation("MU", q, self.at)
        self.assertEqual(ref["regularClose"], 100)
        self.assertEqual(ref["regularClosePriceTime"], q["eventTime"])
        self.assertEqual(ref["regularCloseObservationAgeSeconds"], 8)
        self.assertFalse(ref["regularCloseReconciled"])
        older = self.h.closed_observation("MU", {}, self.at)
        self.assertEqual(older["regularCloseBasis"], "last_known_iex_regular_minute")
        self.assertFalse(older["regularCloseReconciled"])

    async def test_empty_postclose_has_no_coverage_and_retries_after_bounded_delay(
        self,
    ):
        self.at = instant("2025-11-28T18:25:00Z")
        attempts = []

        async def later(w, cal):
            attempts.append(w)
            return [] if len(attempts) == 1 else [record("2025-11-28T17:59:00Z")]

        self.p.history_bars = later
        a = await self.h.get("MU", "1D")
        self.assertFalse(a["postCloseReconciled"])
        self.assertTrue(a["isPartial"])
        self.assertIsNone(a["fetchedThrough"])
        self.assertIsNone(a["asOf"])
        self.assertEqual(len(a["bars"]), 0)
        self.assertEqual(len(attempts), 1)
        self.at += dt.timedelta(seconds=119)
        await self.h.get("MU", "1D")
        self.assertEqual(len(attempts), 1)
        self.at += dt.timedelta(seconds=1)
        b = await self.h.get("MU", "1D")
        self.assertEqual(len(attempts), 2)
        self.assertTrue(b["postCloseReconciled"])
        self.assertFalse(b["isPartial"])
        self.assertEqual(len(b["bars"]), 1)

    async def test_empty_correction_preserves_last_good(self):
        await self.h.get("MU", "1D")

        async def empty(*a):
            return []

        self.p.history_bars = empty
        self.at = instant("2025-11-28T18:24:00Z")
        got = await self.h.get("MU", "1D")
        self.assertEqual(got["refreshError"], "empty_correction_retained")
        self.assertTrue(got["bars"])
        self.assertTrue(got["isPartial"])
        self.assertFalse(got["postCloseReconciled"])

    async def test_late_page_failure_keeps_sqlite_clean(self):
        def request(req):
            if req.url.path.endswith("calendar"):
                return httpx.Response(200, json=SAMPLE)
            if req.url.params.get("page_token"):
                return httpx.Response(429)
            return httpx.Response(
                200,
                json={
                    "bars": {
                        "MU": [
                            {
                                "t": "2025-11-28T14:30:00Z",
                                "o": 10,
                                "h": 13,
                                "l": 8,
                                "c": 12,
                                "v": 2,
                            }
                        ]
                    },
                    "next_page_token": "more",
                },
            )

        p = Providers(
            Settings(self.path, key="fixture", secret="fixture"),
            httpx.MockTransport(request),
        )
        h = History(self.store, p, lambda: self.at)
        try:
            with self.assertRaises(Upstream) as e:
                await h.get("MU", "1D")
            self.assertEqual(e.exception.kind, "provider_rate_limit")
            self.assertEqual(
                self.store.db.execute("SELECT COUNT(*) FROM market_bars").fetchone()[0],
                0,
            )
            self.assertEqual(
                self.store.db.execute(
                    "SELECT COUNT(*) FROM history_coverage"
                ).fetchone()[0],
                0,
            )
            self.assertEqual(
                self.store.db.execute(
                    "SELECT error FROM history_sync_state"
                ).fetchone()[0],
                "provider_rate_limit",
            )
        finally:
            await p.close()

    async def test_timeout_and_transaction_rollback(self):
        good = await self.h.get("MU", "1D")
        self.at = instant("2025-11-28T17:00:00Z")
        self.p.block = asyncio.Event()
        with patch("backend.history_service.FETCH_TIMEOUT_SECONDS", 0.001):
            timed = await self.h.get("MU", "1D")
        self.assertEqual(timed["refreshError"], "history_timeout")
        self.assertEqual(timed["bars"], good["bars"])
        w = plan("MU", "1D", self.at, self.p.cal)
        # Invalid second row tests that the first insertion and coverage cannot leak on rollback.
        with self.assertRaises(KeyError):
            self.h.db.observe(w, iso(self.at), [record("2025-11-28T16:59:00Z"), {}])
        self.assertEqual(self.h.db.bars(w.key, w.start, w.end), good["bars"])
        self.assertEqual(self.h.db.coverage(w)["end_at"], good["fetchedThrough"])

    async def test_maintenance_rotates_and_restarts_without_refetching_closed_sessions(
        self,
    ):
        self.at = instant("2025-11-28T19:00:00Z")
        names = ["AA", "BB", "CC", "DD", "EE", "FF", "GG"]
        await self.h.maintain_once(lambda: names)
        self.assertEqual({x.symbol for x in self.p.calls}, set(names[:6]))
        self.assertEqual(len(self.p.calls), 18)
        await self.h.maintain_once(lambda: names)
        self.assertEqual(len(self.p.calls), 21)
        h = History(self.store, self.p, lambda: self.at)
        await h.maintain_once(lambda: names)
        self.assertEqual(len(self.p.calls), 21)
