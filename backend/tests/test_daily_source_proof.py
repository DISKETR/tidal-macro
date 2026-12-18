"""Exercise the private per-row day receipt through the real SQLite store."""
import asyncio
import datetime as dt
from pathlib import Path
import tempfile
import unittest

from backend.history_service import History
from backend.market import instant, iso
from backend.providers import Upstream
from backend.storage import Store


def bar(t, price=100, volume=100):
    return dict(time=iso(instant(t)), open=price, high=price+2,
                low=price-2, close=price+1, volume=volume)


class Wire:
    def __init__(self):
        self.fetched = []
        self.reply = []
        self.failure = None
        self.start = asyncio.Event()
        self.release = None

    async def calendar(self, now):
        raise AssertionError("day evidence must not contact a new calendar endpoint")

    async def history_bars(self, w, cal):
        self.fetched.append(w)
        self.start.set()
        if self.release:
            await self.release.wait()
        if self.failure:
            raise Upstream(self.failure)
        return [b for b in self.reply if w.start <= b["time"] < w.end]


class DailySourceProof(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dbpath = Path(self.tmp.name)/"daily"
        self.db = Store(self.dbpath)
        self.clock("2025-12-01T18:00:00Z")
        self.provider=Wire()
        self.svc=History(self.db,self.provider,lambda:self.now)

    def tearDown(self):
        self.db.close()
        self.tmp.cleanup()

    def clock(self,v):
        self.now=instant(v)

    async def get(self,s="NVDA",r="3M"):
        return await self.svc.get(s,r)

    async def test_in_window_watermarks_do_not_relabel_old_current_day_cache(self):
        partial=bar("2025-12-01T05:00:00Z")
        confirmed=bar("2025-11-28T05:00:00Z",99,5)
        self.provider.reply=[confirmed,partial]
        first=await self.get()
        self.assertEqual(first["bars"],[confirmed,partial])
        self.assertEqual(first["dailyObservedAfterNyDay"],{confirmed["time"]:iso(self.now)})
        self.assertNotIn("_request_started_at",first["bars"][0])
        self.clock("2025-12-04T21:00:00Z")
        d3=bar("2025-12-03T05:00:00Z",105,55)
        self.provider.reply=[d3]
        later=await self.get()
        self.assertFalse(later["isPartial"])
        self.assertIn(partial,later["bars"])
        self.assertIn(confirmed["time"],later["dailyObservedAfterNyDay"])
        self.assertNotIn(partial["time"],later["dailyObservedAfterNyDay"])
        self.assertGreater(later["asOf"],"2025-12-02T05:00:00.000000Z")
        self.assertGreater(later["fetchedThrough"],"2025-12-02T05:00:00.000000Z")
        self.clock("2025-12-08T20:00:00Z")
        self.provider.reply=[bar("2025-12-05T05:00:00Z",110,70)]
        late=await self.get()
        self.assertGreater(self.provider.fetched[-1].start,partial["time"])
        self.assertIn(partial,late["bars"])
        self.assertNotIn(partial["time"],late["dailyObservedAfterNyDay"])
        self.assertIn(d3["time"],late["dailyObservedAfterNyDay"])
        # In-range, non-expired cached observations keep prior timestamps, not current date.
        cached=await self.get()
        self.assertEqual(cached["coverageStatus"],"cached")
        self.assertEqual(cached["dailyObservedAfterNyDay"],late["dailyObservedAfterNyDay"])
        self.clock("2025-12-08T20:12:00Z")
        self.provider.failure="provider_unavailable"
        stale=await self.get()
        self.assertEqual(stale["coverageStatus"],"cached_on_error")
        self.assertNotIn("dailyObservedAfterNyDay",stale)

    async def test_new_provider_row_after_boundary_conveys_no_final_close_claim(self):
        before=bar("2025-12-01T05:00:00Z")
        self.provider.reply=[before]
        self.assertNotIn("dailyObservedAfterNyDay",await self.get())
        self.clock("2025-12-02T05:00:03Z")
        revised=bar(before["time"],117,550)
        self.provider.reply=[revised]
        after=await self.get()
        self.assertEqual(after["bars"],[revised])
        self.assertEqual(after["dailyObservedAfterNyDay"],{revised["time"]:iso(self.now)})
        self.assertFalse(after["postCloseReconciled"])
        self.assertEqual(after["sessionFilter"],"provider_bar")
        self.assertEqual(after["adjustment"],"raw")

    async def test_fetch_straddling_midnight_started_too_early(self):
        self.clock("2025-12-02T04:59:59.900000Z")
        prev=bar("2025-12-01T05:00:00Z",120,55)
        self.provider.reply=[prev]
        self.provider.release=asyncio.Event()
        task=asyncio.create_task(self.get())
        await self.provider.start.wait()
        self.clock("2025-12-02T05:00:10Z")
        self.provider.release.set()
        wire=await task
        self.assertEqual(wire["bars"],[prev])
        self.assertNotIn("dailyObservedAfterNyDay",wire)
        self.assertLess(wire["asOf"],"2025-12-02T05:00:00.000000Z")

    async def test_cancellation_arriving_in_request_never_proves_affected_daily_volume(self):
        self.clock("2025-12-02T21:00:00Z")
        known=bar("2025-12-01T05:00:00Z",115,700)
        safe=bar("2025-11-28T05:00:00Z",108,12)
        self.provider.reply=[safe,known]
        self.provider.release=asyncio.Event()
        task=asyncio.create_task(self.get())
        await self.provider.start.wait()
        self.clock("2025-12-02T21:00:01Z")
        self.svc.record_trade_review("NVDA","2025-12-01","opaque-fixture-id",self.now,
                                     instant("2025-12-01T18:31:00Z"),114.25)
        self.provider.release.set()
        mixed=await task
        self.assertNotIn(known["time"],mixed.get("dailyObservedAfterNyDay",{}))
        self.clock("2025-12-02T21:00:06Z")
        next_body=await self.get()
        self.assertFalse(next_body["historyIntegrityPending"])
        self.assertIn(known,next_body["bars"]) # price not in the OHLC of the bucket
        self.assertIn(safe["time"],next_body["dailyObservedAfterNyDay"])
        self.assertNotIn(known["time"],next_body["dailyObservedAfterNyDay"]) # volume may still include cancelled print

    def test_ny_dst_changes_month_and_early_close_not_utc_midnight(self):
        checks=[
            ("2026-03-06T05:00:00Z","2026-03-07T04:59:59Z",False),
            ("2026-03-06T05:00:00Z","2026-03-07T05:00:00Z",True),
            ("2026-03-09T04:00:00Z","2026-03-10T03:59:59Z",False),
            ("2026-03-09T04:00:00Z","2026-03-10T04:00:00Z",True),
            ("2026-03-09T05:00:00Z","2026-03-10T04:00:00Z",False),
            ("2026-11-02T05:00:00Z","2026-11-03T04:59:59Z",False),
            ("2026-11-02T05:00:00Z","2026-11-03T05:00:00Z",True),
            ("2025-11-28T05:00:00Z","2025-11-28T19:00:00Z",False), # post early close, same NY day
            ("2025-11-28T05:00:00Z","2025-11-29T05:00:00Z",True),
        ]
        for t,start,ok in checks:
            with self.subTest(t=t,start=start):
                v=iso(instant(start));cov=dict(end_at=v,refreshed_at=v)
                self.assertEqual(bool(self.svc.daily_source_observed(bar(t),v,cov,[])),ok)
