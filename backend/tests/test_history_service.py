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

    async def test_cancelled_last_trade_cannot_reappear_as_closed_regular_reference(
        self,
    ):
        from backend.realtime import Hub
        from backend.market import quote

        self.at = instant("2025-11-28T18:24:00Z")
        prior = record("2025-11-28T17:59:00Z")
        prior["close"] = 11
        response = [prior]

        async def bars(*a):
            return response

        async def snapshots(*a):
            return {}  # blank replacement, not a positive quote

        self.p.history_bars = bars
        self.p.snapshots = snapshots
        seeded = await self.h.get("MU", "1D")
        self.assertTrue(seeded["postCloseReconciled"])
        h = Hub(self.p, self.store, 3)
        h.history = self.h
        peer = h.add()
        peer.symbols = ["MU"]
        h.confirmed = {"MU"}
        with patch("backend.realtime.clock", side_effect=lambda: self.at):
            h.trade(
                {
                    "T": "t",
                    "i": 7,
                    "x": "V",
                    "S": "MU",
                    "t": "2025-11-28T17:59:11Z",
                    "p": 11,
                }
            )
            self.at += dt.timedelta(seconds=2)
            h.trade_notice(
                {
                    "T": "x",
                    "i": 7,
                    "a": "C",
                    "x": "V",
                    "S": "MU",
                    "t": iso(self.at),
                    "p": 11,
                }
            )
            self.assertIsNone(h.get("MU"))
            self.assertTrue(h.integrity.packet("MU")["invalidateQuote"])
            message = next(
                i
                for i in peer.queue._queue
                if i["type"] == "snapshot"
                and "regularCloseUnavailableReason" in i["items"][0]
            )
            self.assertEqual(
                message["items"][0]["regularCloseIntegrityAt"], iso(self.at)
            )
            self.assertEqual(
                self.h.closed_observation("MU", {}, self.at)[
                    "regularCloseUnavailableReason"
                ],
                "history_trade_reverification_pending",
            )
            self.at += dt.timedelta(seconds=3)
            unchanged = await self.h.get("MU", "1D")
            self.assertTrue(unchanged["historyIntegrityPending"])
            self.assertFalse(unchanged["postCloseReconciled"])
            self.assertEqual(unchanged["bars"], [])
            # An earlier confirmed, non-revoked tick must not bypass the historical guard.
            alternative = quote(
                "MU",
                {"t": "2025-11-28T17:56:00Z", "p": 9, "x": "V", "i": 6},
                {},
                {},
                self.p.cal,
                self.at,
            )
            h.save(alternative)
            self.assertNotIn(
                "regularClose", self.h.closed_observation("MU", alternative, self.at)
            )
        await h.close()
        self.store.close()
        self.store = Store(self.path)
        self.h = History(self.store, self.p, lambda: self.at)
        previous = await self.h.get("MU", "1D")
        self.assertTrue(previous["historyIntegrityPending"])
        self.assertNotIn("regularClose", self.h.closed_observation("MU", {}, self.at))
        self.at += dt.timedelta(seconds=121)
        response = [dict(prior, close=9)]
        repaired = await self.h.get("MU", "1D")
        self.assertFalse(repaired["historyIntegrityPending"])
        self.assertTrue(repaired["postCloseReconciled"])
        self.assertEqual(repaired["bars"][0]["close"], 9)
        self.assertEqual(
            self.h.closed_observation("MU", {}, self.at)["regularClose"], 9
        )

    async def test_uncertain_original_minute_never_uses_notification_as_execution_time(
        self,
    ):
        self.at = instant("2025-11-28T18:24:00Z")

        async def bars(*a):
            return [record("2025-11-28T17:59:00Z")]

        self.p.history_bars = bars
        await self.h.get("MU", "1D")
        self.at += dt.timedelta(seconds=2)
        self.h.record_trade_review("MU", "2025-11-28", "V:90", self.at, None, 11)
        self.at += dt.timedelta(seconds=2)
        reviewed = await self.h.get("MU", "1D")
        self.assertFalse(reviewed["postCloseReconciled"])
        self.assertTrue(reviewed["historyIntegrityPending"])
        self.assertNotIn("regularClose", self.h.closed_observation("MU", {}, self.at))
        other = self.h.closed_observation("AB", {}, self.at)
        self.assertNotIn("regularCloseUnavailableReason", other)

    async def test_intraday_old_trade_revocation_notifies_only_affected_chart(self):
        from backend.realtime import Hub

        self.at = instant("2025-11-28T16:20:00Z")
        stale = record("2025-11-28T15:59:00Z")
        stale.update(close=100)
        replacement = record("2025-11-28T15:59:00Z")
        replacement.update(close=99)
        entered = asyncio.Event()
        late = asyncio.Event()
        requests = 0

        async def bars(w, cal):
            nonlocal requests
            requests += 1
            if requests == 2:
                entered.set()
                await late.wait()
            return [stale if requests < 3 else replacement]

        self.p.history_bars = bars
        original = await self.h.get("MU", "1D")
        self.assertEqual(original["bars"][0]["close"], 100)
        h = Hub(self.p, self.store, 3)
        h.history = self.h
        a, b = h.add(), h.add()
        a.symbols = ["MU"]
        b.symbols = ["AB"]
        h.confirmed = {"MU", "AB"}
        stamp = iso(self.at)
        try:
            with patch("backend.realtime.clock", side_effect=lambda: self.at):
                h.trade(
                    dict(T="t", S="MU", x="V", i=7, p=100, t="2025-11-28T15:59:58Z")
                )
                h.trade(
                    dict(T="t", S="MU", x="V", i=90, p=102, t="2025-11-28T16:19:00Z")
                )
                self.at = instant("2025-11-28T16:29:00Z")
                earlier = asyncio.create_task(self.h.get("MU", "1D"))
                await asyncio.wait_for(entered.wait(), 0.5)
                self.at = instant("2025-11-28T16:30:00Z")
                stamp = iso(self.at)
                h.trade_notice(dict(T="x", S="MU", i=7, x="V", p=100, a="C", t=stamp))
                self.assertEqual(h.get("MU")["price"], 102)
                self.assertIsNone(h.integrity.packet("MU"))
                notices = [
                    r for r in a.queue._queue if r["type"] == "history-invalidate"
                ]
                self.assertEqual(len(notices), 1)
                n = notices[0]
                self.assertEqual(
                    (
                        n["symbol"],
                        n["affectedTradingDate"],
                        n["historyIntegrityAt"],
                        n["feed"],
                    ),
                    ("MU", "2025-11-28", stamp, "iex"),
                )
                self.assertNotIn("price", n)
                self.assertNotIn("regularCloseUnavailableReason", n)
                self.assertFalse(
                    any(r["type"] == "history-invalidate" for r in b.queue._queue)
                )
                h.trade_notice(dict(T="x", S="MU", i=7, x="V", p=100, a="C", t=stamp))
                self.assertEqual(
                    sum(r["type"] == "history-invalidate" for r in a.queue._queue), 1
                )
                late.set()
                out_of_order = await asyncio.wait_for(earlier, 0.5)
                self.assertLess(out_of_order["asOf"], stamp)
                self.assertEqual(out_of_order["historyIntegrityAt"], stamp)
                self.assertTrue(out_of_order["historyIntegrityPending"])
                self.assertEqual(out_of_order["bars"], [])
                self.at += dt.timedelta(seconds=1)
                valid = await self.h.get("MU", "1D")
                self.assertGreater(valid["asOf"], stamp)
                self.assertEqual(valid["historyIntegrityAt"], stamp)
                self.assertFalse(valid["historyIntegrityPending"])
                self.assertEqual(valid["bars"][0]["close"], 99)
                other = await self.h.get("AB", "1D")
                self.assertFalse(other["historyIntegrityPending"])
                self.assertIsNone(other["historyIntegrityAt"])
        finally:
            late.set()
            await h.close()

    async def test_unknown_original_minute_cannot_be_released_by_unrelated_later_bar(
        self,
    ):
        from backend.realtime import Hub

        self.at = instant("2025-11-28T16:25:00Z")
        requests = []
        response = [
            dict(record("2025-11-28T15:59:00Z"), close=100),
            dict(record("2025-11-28T16:19:00Z"), close=101),
        ]

        async def bars(w, cal):
            requests.append(w)
            return [row for row in response if w.start <= row["time"] < w.end]

        self.p.history_bars = bars
        self.assertEqual(
            [row["close"] for row in (await self.h.get("MU", "1D"))["bars"]], [100, 101]
        )
        h = Hub(self.p, self.store, 3)
        h.history = self.h
        mu, ab = h.add(), h.add()
        mu.symbols = ["MU"]
        ab.symbols = ["AB"]
        h.confirmed = {"MU", "AB"}
        self.at = instant("2025-11-28T16:30:00Z")
        try:
            with patch("backend.realtime.clock", side_effect=lambda: self.at):
                # We have a prior aggregated minute but never received original ID7 itself.
                h.trade(
                    {
                        "T": "t",
                        "S": "MU",
                        "i": 90,
                        "x": "V",
                        "p": 102,
                        "t": "2025-11-28T16:19:15Z",
                    }
                )
                h.trade_notice(
                    {
                        "T": "x",
                        "S": "MU",
                        "i": 7,
                        "x": "V",
                        "a": "C",
                        "p": 100,
                        "t": iso(self.at),
                    }
                )
                saw = [r for r in mu.queue._queue if r["type"] == "history-invalidate"]
                self.assertEqual(len(saw), 1)
                self.assertFalse(
                    any(r["type"] == "history-invalidate" for r in ab.queue._queue)
                )
                self.at += dt.timedelta(seconds=3)
                blocked = await self.h.get("MU", "1D")
                self.assertTrue(
                    blocked["historyIntegrityPending"],
                    "tail 101 cannot prove earlier original minute",
                )
                self.assertEqual(blocked["bars"], [])
                self.assertEqual(blocked["historyPendingTradingDates"], ["2025-11-28"])
                self.assertEqual(
                    blocked["refreshError"], "history_original_minute_unverified"
                )
                self.assertEqual(h.get("MU")["price"], 102)
                # Even mutating both bars cannot prove which trade the notice described.
                response[0]["close"] = 99
                response[1]["close"] = 98
                self.at += dt.timedelta(minutes=6)
                again = await self.h.get("MU", "1D")
                self.assertTrue(again["historyIntegrityPending"])
                self.assertEqual(again["bars"], [])
                self.assertEqual(
                    len(requests), 1, "unknown minute must not spin provider requests"
                )
                control = await self.h.get("AB", "1D")
                self.assertFalse(control["historyIntegrityPending"])
                self.assertEqual([r["close"] for r in control["bars"]], [99, 98])
        finally:
            await h.close()

    async def test_unknown_hold_persists_and_same_identity_proof_then_forces_full_refetch(
        self,
    ):
        from backend.realtime import Hub
        from backend.trade_integrity import Rejected, ref

        requests = []
        bad = dict(record("2025-11-28T15:59:00Z"), close=100, high=101)
        tail = dict(record("2025-11-28T16:19:00Z"), close=101, high=102)
        previous = dict(record("2025-11-26T16:00:00Z"), close=81, high=82)
        rows = [previous, bad, tail]

        async def bars(w, cal):
            requests.append(w)
            return [v for v in rows if w.start <= v["time"] < w.end]

        self.p.history_bars = bars
        self.at = instant("2025-11-28T16:25:00Z")
        await self.h.get("MU", "1D")
        await self.h.get("MU", "1W")
        self.at = instant("2025-11-28T16:30:00Z")
        h = Hub(self.p, self.store, 3)
        h.history = self.h
        a = h.add()
        a.symbols = ["MU"]
        h.confirmed = {"MU"}
        with patch("backend.realtime.clock", side_effect=lambda: self.at):
            h.trade(dict(T="t", S="MU", x="V", i=90, p=102, t="2025-11-28T16:19:12Z"))
            h.trade_notice(
                dict(T="x", S="MU", x="V", i=7, p=100, a="C", t=iso(self.at))
            )
        await h.close()
        self.store.close()
        self.store = Store(self.path)
        self.h = History(self.store, self.p, lambda: self.at)
        self.at += dt.timedelta(seconds=2)
        earlier = await self.h.get("MU", "1D")
        self.assertEqual(earlier["refreshError"], "history_original_minute_unverified")
        self.assertEqual(earlier["bars"], [])
        week = await self.h.get("MU", "1W")
        self.assertEqual([b["close"] for b in week["bars"]], [81])
        self.assertEqual(week["historyPendingTradingDates"], ["2025-11-28"])
        wr = plan("MU", "5Y", self.at, self.p.cal)
        other_buckets = [
            record("2025-11-17T05:00:00Z"),
            record("2025-11-24T05:00:00Z"),
            record("2025-12-01T05:00:00Z"),
        ]
        kept = self.h.checked_bars(wr, other_buckets, None, self.h.reviewed_windows(wr))
        self.assertEqual(
            [q["time"] for q in kept],
            [other_buckets[0]["time"], other_buckets[2]["time"]],
        )
        h = Hub(self.p, self.store, 3)
        h.history = self.h
        original = instant("2025-11-28T15:59:58Z")
        key = ref("MU", "V", 7, original)
        try:
            self.at += dt.timedelta(seconds=1)
            with patch("backend.realtime.clock", side_effect=lambda: self.at):
                # Formal REST record for the exact revoked ID establishes its execution minute.
                h.reject_trade("MU", Rejected(key, original, "trade_canceled", 100))
                self.assertEqual(h.get("MU")["price"], 102)
            self.at += dt.timedelta(seconds=1)
            rows[1] = dict(
                bad, close=99, high=100
            )  # unchanged revoked number still appears in the candle.
            masked = await self.h.get("MU", "1D")
            self.assertTrue(masked["historyIntegrityPending"])
            self.assertEqual([b["close"] for b in masked["bars"]], [101])
            requests_before = len(requests)
            self.at += dt.timedelta(seconds=121)
            rows[1] = dict(bad, close=99, high=99)
            valid = await self.h.get("MU", "1D")
            self.assertEqual(len(requests), requests_before + 1)
            self.assertEqual(requests[-1].start, iso(instant("2025-11-28T14:30:00Z")))
            self.assertFalse(valid["historyIntegrityPending"])
            self.assertEqual(valid["historyPendingTradingDates"], [])
            self.assertEqual([b["close"] for b in valid["bars"]], [99, 101])
        finally:
            await h.close()

    async def test_regular_close_uses_all_ohlc_fields_of_last_bar_for_integrity(self):
        early = instant("2025-11-28T17:59:35Z")
        previous = dict(
            record("2025-11-26T20:59:00Z"), open=81, high=83, low=80, close=82
        )
        payload = {}

        async def bars(w, cal):
            return [previous] if w.trading_day == "2025-11-26" else [payload[w.symbol]]

        self.p.history_bars = bars
        variants = {
            "OPEN": dict(open=100, high=102, low=98, close=99),
            "HIGH": dict(open=98, high=100, low=97, close=99),
            "LOW": dict(open=102, high=104, low=100, close=101),
            "CLOSE": dict(open=101, high=103, low=98, close=100),
        }
        for s, variant in variants.items():
            with self.subTest(field=s):
                self.at = instant("2025-11-28T18:31:00Z")
                seed = dict(
                    record("2025-11-28T17:59:00Z"), open=99, high=100, low=96, close=100
                )
                payload[s] = seed
                await self.h.get(s, "1D")
                self.at += dt.timedelta(seconds=1)
                self.h.record_trade_review(
                    s, "2025-11-28", f"V:{s}", self.at, early, 100
                )
                self.at += dt.timedelta(seconds=1)
                payload[s] = {**seed, **variant}
                hist = await self.h.get(s, "1D")
                self.assertTrue(hist["historyIntegrityPending"])
                self.assertEqual(hist["bars"], [])
                closed = self.h.closed_observation(s, {}, self.at)
                self.assertEqual(
                    closed.get("regularCloseUnavailableReason"),
                    "history_trade_reverification_pending",
                )
                self.assertNotIn("regularClose", closed)
                old = await self.h.get(s, "1D", dt.date(2025, 11, 26))
                self.assertEqual(old["bars"][0]["close"], 82)
                self.assertFalse(old["historyIntegrityPending"])
                self.at += dt.timedelta(seconds=121)
                payload[s] = dict(seed, open=98, high=99, low=96, close=99)
                fresh = await self.h.get(s, "1D")
                self.assertFalse(fresh["historyIntegrityPending"])
                self.assertEqual(
                    self.h.closed_observation(s, {}, self.at)["regularClose"], 99
                )

    async def test_known_cancellations_protect_every_exposed_candle_timeframe(self):
        affected = dt.date(2025, 11, 28)
        session_minute = instant("2025-11-28T15:59:22Z")
        # Bars are left-aligned in New York; the holiday week and month have
        # their own buckets rather than inheriting the UTC notification day.
        windows = {
            "1D": ("2025-11-28T15:59:00Z", "2025-11-28T16:00:00Z"),
            "1W": ("2025-11-28T15:55:00Z", "2025-11-26T16:00:00Z"),
            **dict.fromkeys(
                ("1M", "3M", "6M", "YTD", "1Y"),
                ("2025-11-28T05:00:00Z", "2025-11-26T05:00:00Z"),
            ),
            "5Y": ("2025-11-24T05:00:00Z", "2025-12-01T05:00:00Z"),
            "ALL": ("2025-11-01T04:00:00Z", "2025-12-01T05:00:00Z"),
        }
        fields = {
            "open": dict(open=100, high=102, low=98, close=99),
            "high": dict(open=98, high=100, low=97, close=99),
            "low": dict(open=102, high=104, low=100, close=101),
            "close": dict(open=101, high=103, low=98, close=100),
        }
        clean = dict(open=98, high=99, low=96, close=99)
        for ri, (r, (bucket, other)) in enumerate(windows.items()):
            for fi, (field, dirty) in enumerate(fields.items()):
                with self.subTest(range=r, matching_field=field):
                    self.at = instant("2025-12-01T21:30:00Z")
                    day = affected if r == "1D" else None
                    symbol = f"CASE{ri}{fi}"
                    old_bar = dict(record(bucket), **dirty)
                    other_bar = dict(record(other), **dirty)
                    payload = [old_bar, other_bar]
                    calls = []

                    async def upstream(w, cal):
                        calls.append(w)
                        return sorted(
                            [b for b in payload if w.start <= b["time"] < w.end],
                            key=lambda b: b["time"],
                        )

                    self.p.history_bars = upstream
                    initial = await self.h.get(symbol, r, day)
                    self.assertEqual(len(initial["bars"]), 2)
                    self.at += dt.timedelta(seconds=5)
                    self.h.record_trade_review(
                        symbol, str(affected), "V:77", self.at, session_minute, 100
                    )
                    self.at += dt.timedelta(seconds=1)
                    repeated = await self.h.get(symbol, r, day)
                    self.assertEqual(len(calls), 2)  # fresh, identical source page
                    self.assertTrue(repeated["historyIntegrityPending"])
                    self.assertTrue(repeated["isPartial"])
                    self.assertEqual(
                        repeated["historyPendingTradingDates"], [str(affected)]
                    )
                    self.assertEqual(repeated["bars"], [other_bar])
                    self.assertEqual(
                        repeated["refreshError"], "history_trade_reverification_pending"
                    )
                    distinct = await self.h.get(f"OTHER{ri}{fi}", r, day)
                    self.assertFalse(distinct["historyIntegrityPending"])
                    self.assertIn(old_bar, distinct["bars"])
                    payload[:] = [dict(record(bucket), **clean), other_bar]
                    self.at += dt.timedelta(seconds=119)
                    self.assertTrue(
                        (await self.h.get(symbol, r, day))["historyIntegrityPending"]
                    )
                    self.assertEqual(len(calls), 3)
                    self.at += dt.timedelta(seconds=1)
                    fixed = await self.h.get(symbol, r, day)
                    self.assertFalse(fixed["historyIntegrityPending"])
                    self.assertFalse(fixed["isPartial"])
                    self.assertEqual(fixed["historyPendingTradingDates"], [])
                    self.assertIn(payload[0], fixed["bars"])
                    self.assertIn(other_bar, fixed["bars"])
                    self.assertEqual(len(calls), 4)

    async def test_unknown_cancellation_holds_overlapping_aggregate_only(self):
        self.at = instant("2025-12-01T21:30:00Z")
        day = "2025-11-28"
        for r, bucket, other in (
            ("1M", "2025-11-28T05:00:00Z", "2025-12-01T05:00:00Z"),
            ("5Y", "2025-11-24T05:00:00Z", "2025-12-01T05:00:00Z"),
            ("ALL", "2025-11-01T04:00:00Z", "2025-12-01T05:00:00Z"),
        ):
            with self.subTest(range=r):
                sym = f"U{r}"
                self.h.record_trade_review(sym, day, "V:76", self.at)
                self.at += dt.timedelta(seconds=1)

                async def upstream(*unused):
                    # No amount of changed OHLC proves which minute was removed here.
                    return [record(bucket), record(other)]

                self.p.history_bars = upstream
                view = await self.h.get(sym, r)
                self.assertTrue(view["historyIntegrityPending"])
                self.assertEqual(view["historyPendingTradingDates"], [day])
                self.assertEqual(
                    view["refreshError"], "history_original_minute_unverified"
                )
                self.assertEqual(view["bars"], [record(other)])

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
