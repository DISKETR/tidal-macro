"""Synthetic Alpaca docs-shaped inputs. No network, no real API key, no trade orders."""

import asyncio
import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import httpx
from backend.config import Settings
from backend.market import NY, iso, instant, quote, sessions
from backend.providers import Providers
from backend.realtime import Hub
from backend.storage import Store

NOW = instant("2025-11-28T15:30:00Z")
DAY = NOW.astimezone(NY).date()
CAL = sessions(
    [
        {"date": "2025-11-26", "open": "09:30", "close": "16:00"},
        {"date": "2025-11-28", "open": "09:30", "close": "13:00"},
    ]
)
STD = {"x": "V", "S": "MU", "i": 100, "p": 10, "t": iso(NOW - dt.timedelta(seconds=1))}


def q(**changes):
    row = (
        dict(STD, **changes)
        if not any(k in STD for k in changes)
        else {**STD, **changes}
    )
    return quote("MU", row, {}, {}, CAL, NOW)


def notice(**changes):
    return {"T": "x", "S": "MU", "x": "V", "a": "C", "i": 100, "t": iso(NOW), **changes}


class Fake:
    cal = CAL
    cal_span = DAY

    def __init__(self):
        self.calls = 0
        self.response = lambda: {"MU": q()}
        self.arrived = None
        self.gate = None

    async def snapshots(self, ss):
        self.calls += 1
        result = self.response()
        if self.arrived:
            self.arrived.set()
        if self.gate:
            await self.gate.wait()
        return result


class Integrity(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "q.db"
        self.db = Store(self.path)
        self.p = Fake()
        self.h = Hub(self.p, self.db, 3)
        self.peer = self.h.add()
        self.peer.symbols = ["MU"]
        self.h.confirmed = {"MU"}
        self.clock = patch("backend.realtime.clock", return_value=NOW)
        self.clock.start()

    async def asyncTearDown(self):
        await self.h.close()
        self.db.close()
        self.tmp.cleanup()
        self.clock.stop()

    def test_rest_update_flag(self):
        for invalid in ("canceled", "incorrect", "ambiguous", "", None, False, {}):
            with self.subTest(flag=invalid):
                self.assertIsNone(q(u=invalid))
        self.assertEqual(q()["price"], 10)
        self.assertEqual(q(u="corrected", p=15)["tradeUpdate"], "corrected")

    async def test_cancel_persists_across_restart_and_never_resurrects_original(self):
        self.h.save(q())
        self.h.flush()
        self.h.trade_notice(notice())
        self.assertIsNone(self.h.get("MU"))
        self.assertIsNone(self.db.quote("MU"))
        frames = [row for row in self.peer.queue._queue if row["type"] == "snapshot"]
        self.assertEqual(
            frames[-1]["items"],
            [
                dict(
                    symbol="MU",
                    error="trade_canceled",
                    invalidateQuote=True,
                    quoteRevision=1,
                )
            ],
        )
        await self.h.close()
        self.db.close()
        self.db = Store(self.path)
        self.h = Hub(self.p, self.db, 3)
        self.assertEqual((await self.h.snapshots(["MU"]))[0]["error"], "trade_canceled")
        self.h.trade(
            {"T": "t", **STD}
        )  # no viewer after restart and same canceled id regardless
        self.assertIsNone(self.h.get("MU"))
        self.p.response = lambda: {
            "MU": q(i=101, p=11, t=iso(NOW - dt.timedelta(seconds=14)))
        }
        self.h.checked.clear()
        new = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(
            (new["price"], new["quoteRevision"], new["quoteIntegrity"]),
            (11, 2, "verified"),
        )
        self.assertNotIn("tradeId", new)
        self.assertNotIn("tradeExchange", new)
        self.h.checked.clear()
        self.p.response = lambda: {"MU": q()}
        later = (await self.h.snapshots(["MU"]))[0]
        self.assertNotEqual(later["price"], 10)

    async def test_recovered_revision_keeps_serial_ws_trades_visible_for_all_viewers(
        self,
    ):
        self.h.save(q(i=100))
        self.h.trade_notice(notice(i=100))
        self.p.response = lambda: {
            "MU": q(i=101, p=11, t=iso(NOW - dt.timedelta(seconds=3)))
        }
        recovered = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(
            (recovered["quoteRevision"], recovered["quoteIntegrity"]), (2, "verified")
        )
        self.h.trade(
            {
                "T": "t",
                **STD,
                "i": 102,
                "p": 12,
                "t": iso(NOW - dt.timedelta(seconds=2)),
            }
        )
        latest = next(
            row for row in reversed(self.peer.queue._queue) if row["type"] == "trade"
        )
        self.assertEqual(
            (
                latest.get("quoteRevision"),
                latest.get("quoteIntegrity"),
                latest["price"],
            ),
            (2, "verified", 12),
        )
        self.h.trade_notice(notice(i=102))
        self.assertEqual(self.h.integrity.packet("MU")["quoteRevision"], 3)
        self.h.trade(
            {
                "T": "t",
                **STD,
                "i": 103,
                "p": 13,
                "t": iso(NOW - dt.timedelta(seconds=1)),
            }
        )
        self.h.trade({"T": "t", **STD, "i": 104, "p": 14, "t": iso(NOW)})
        self.h.trade(
            {"T": "t", **STD, "i": 100, "p": 999, "t": iso(NOW)}
        )  # Invalidated identity; must not displace valid quote.
        frames = [
            (i["quoteRevision"], i["price"])
            for i in self.peer.queue._queue
            if i["type"] == "trade"
        ]
        self.assertEqual(frames, [(2, 12), (4, 13), (4, 14)])
        self.h.flush()
        await self.h.close()
        self.db.close()
        self.db = Store(self.path)
        self.h = Hub(self.p, self.db, 3)
        self.p.response = lambda: {"MU": q(i=104, p=14, t=iso(NOW))}
        next_session = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(
            (
                next_session["quoteRevision"],
                next_session["quoteIntegrity"],
                next_session["price"],
            ),
            (4, "verified", 14),
        )

    async def test_recovered_revision_carries_across_a_new_eastern_trading_date(self):
        self.h.save(q(i=100))
        self.h.trade_notice(notice(i=100))
        self.p.response = lambda: {
            "MU": q(i=101, p=11, t=iso(NOW - dt.timedelta(seconds=3)))
        }
        recovered = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(recovered["quoteRevision"], 2)
        monday = instant("2025-12-01T15:00:01Z")
        self.p.cal = sessions(
            [{"date": "2025-12-01", "open": "09:30", "close": "16:00"}]
        )
        self.p.cal_span = monday.astimezone(NY).date()
        with patch("backend.realtime.clock", return_value=monday):
            self.h.trade(
                {"T": "t", **STD, "i": 102, "p": 12, "t": "2025-12-01T15:00:00Z"}
            )
            recent = next(
                i for i in reversed(self.peer.queue._queue) if i["type"] == "trade"
            )
            self.assertEqual(
                (
                    recent.get("quoteRevision"),
                    recent.get("quoteIntegrity"),
                    recent["price"],
                ),
                (2, "verified", 12),
            )
            self.assertEqual(recent["tradingDate"], "2025-12-01")

    async def test_uint64_high_half_corrections_persist_without_rounding(self):
        ids = [2**63, 2**64 - 1]
        for trade_id in ids:
            stamp = iso(NOW - dt.timedelta(microseconds=1))
            with tempfile.TemporaryDirectory() as d:
                path = Path(d) / "uint64.db"
                db = Store(path)
                service = Fake()
                h = Hub(service, db, 3)
                peer = h.add()
                peer.symbols = ["MU"]
                h.confirmed = {"MU"}
                try:
                    h.trade({"T": "t", **STD, "i": trade_id, "p": 41, "t": stamp})
                    visible = next(x for x in peer.queue._queue if x["type"] == "trade")
                    self.assertNotIn("tradeId", visible)
                    self.assertEqual(h.get("MU")["tradeId"], trade_id)
                    h.flush()
                    self.assertEqual(db.quote("MU")["tradeId"], trade_id)
                    for bad in (-1, 2**64, True):
                        self.assertIsNone(q(i=bad))
                        h.trade({"T": "t", **STD, "i": bad, "p": 123, "t": iso(NOW)})
                        h.trade_notice(notice(i=bad))
                        self.assertEqual(h.get("MU")["price"], 41)
                    h.trade_notice(notice(i=trade_id))
                    self.assertTrue(h.integrity.packet("MU")["invalidateQuote"])
                    await h.close()
                    db.close()
                    db = Store(path)
                    h = Hub(service, db, 3)
                    after = h.add()
                    after.symbols = ["MU"]
                    h.confirmed = {"MU"}
                    h.trade({"T": "t", **STD, "i": trade_id, "p": 43, "t": iso(NOW)})
                    service.response = lambda: {"MU": q(i=trade_id, p=44)}
                    missing = (await h.snapshots(["MU"]))[0]
                    self.assertTrue(missing["invalidateQuote"])
                    self.assertNotIn("price", missing)
                finally:
                    await h.close()
                    db.close()

    async def test_revoked_rest_repeat_does_not_poison_verified_current_after_reconnect(
        self,
    ):
        self.h.save(q())
        self.h.trade_notice(notice())
        self.p.response = lambda: {"MU": q()}
        pending = (await self.h.snapshots(["MU"]))[0]
        self.assertTrue(pending["invalidateQuote"])
        self.assertNotIn("price", pending)
        # A legitimately identified earlier trade can be the authoritative replacement.
        valid = q(i=101, p=12, t=iso(NOW - dt.timedelta(seconds=4)))
        self.h.save(valid)
        for _ in range(2):
            self.h.checked.clear()
            row = (await self.h.snapshots(["MU"]))[0]
            self.assertEqual(
                (row["price"], row["quoteRevision"], row["isCached"]), (12, 2, True)
            )
            self.assertIsNone(row.get("error"))
            self.assertFalse(row["isStale"])
        monday = instant("2025-12-01T15:05:01Z")
        self.p.cal = sessions(
            [{"date": "2025-12-01", "open": "09:30", "close": "16:00"}]
        )
        self.p.cal_span = monday.astimezone(NY).date()
        with patch("backend.realtime.clock", return_value=monday):
            self.h.trade(
                {"T": "t", **STD, "i": 102, "p": 120.15, "t": "2025-12-01T15:05:00Z"}
            )
            self.h.flush()
            await self.h.close()
            self.db.close()
            self.db = Store(self.path)
            self.h = Hub(self.p, self.db, 3)
            after = (await self.h.snapshots(["MU"]))[0]
            self.assertEqual(
                (after["price"], after["quoteRevision"], after["quoteIntegrity"]),
                (120.15, 2, "verified"),
            )
            self.assertNotIn("error", after)
            self.assertFalse(after["isStale"])

    async def test_prior_notice_different_day_or_venue_does_not_erase_newer(self):
        recent = q(i=103, p=12, t=iso(NOW - dt.timedelta(microseconds=1)))
        self.h.save(recent)
        for x in [
            notice(i=100),
            notice(i=103, x="Q"),
            notice(i=103, t="2025-11-26T15:30:00Z"),
        ]:
            self.h.trade_notice(x)
            self.assertEqual(self.h.get("MU")["price"], 12)
        self.assertEqual(self.h.integrity.state("MU"), (0, None))
        self.h.trade(
            {"T": "t", **STD}
        )  # unrelated earlier replay still doesn't replace
        self.assertEqual(self.h.get("MU")["price"], 12)

    async def test_correction_notice_is_never_itself_a_new_trade_timestamp(self):
        self.h.save(q())
        self.h.trade_notice(
            {
                "T": "c",
                "S": "MU",
                "x": "V",
                "oi": 100,
                "ci": 101,
                "cp": 999,
                "t": iso(NOW),
            }
        )
        self.assertIsNone(self.h.get("MU"))
        self.assertEqual(
            self.h.integrity.packet("MU")["error"], "trade_corrected_pending"
        )
        self.h.trade({"T": "t", **STD})
        self.assertIsNone(self.h.get("MU"))
        # Recovered older event comes with a distinct verified identity, not from the notice time.
        timestamp = iso(NOW - dt.timedelta(seconds=2))
        updated = self.h.save(q(i=101, p=12, t=timestamp, u="corrected"))
        self.assertEqual(
            (updated["price"], updated["eventTime"], updated["quoteRevision"]),
            (12, timestamp, 2),
        )

    async def test_definite_old_rest_cancellation_does_not_mark_new_quote_stale(self):
        self.h.save(q(i=103, p=12, t=iso(NOW)))
        from backend.trade_integrity import SnapshotBatch, Rejected, ref

        result = SnapshotBatch()
        old = instant(STD["t"])
        result.rejected["MU"] = Rejected(
            ref("MU", "V", 100, old), old, "trade_canceled"
        )
        self.p.response = lambda: result
        row = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(row["price"], 12)
        self.assertTrue(row["isCached"])
        self.assertFalse(row["isStale"])
        self.assertNotIn("error", row)

    async def test_no_id_cannot_bypass_active_barrier(self):
        self.h.save(q())
        self.h.trade_notice(notice(a="E"))
        self.p.response = lambda: {"MU": q(i=None, p=88)}
        row = (await self.h.snapshots(["MU"]))[0]
        self.assertTrue(row["invalidateQuote"])
        self.assertNotIn("price", row)
        self.assertIsNone(self.h.get("MU"))

    async def test_inflight_pre_cancel_snapshot_cannot_clear_barrier(self):
        self.h.save(q())
        self.p.response = lambda: {"MU": q(i=101, p=77)}
        self.p.arrived = asyncio.Event()
        self.p.gate = asyncio.Event()
        task = asyncio.create_task(self.h.snapshots(["MU"]))
        await asyncio.wait_for(self.p.arrived.wait(), 0.5)
        self.h.trade_notice(notice())
        self.p.gate.set()
        self.assertTrue((await task)[0]["invalidateQuote"])
        self.assertIsNone(self.h.get("MU"))
        row = (await self.h.snapshots(["MU"]))[0]
        self.assertEqual(row["price"], 77)
        self.assertEqual(row["quoteRevision"], 2)

    async def test_recheck_coalesces_duplicates_and_no_request_without_viewer(self):
        self.h.save(q())
        self.p.response = lambda: {"MU": q(i=101, p=12)}
        for _ in range(30):
            self.h.trade_notice(notice())
        await asyncio.wait_for(self.h.refresh_task, 0.8)
        self.assertEqual(self.p.calls, 1)
        self.assertEqual(self.h.get("MU")["price"], 12)
        self.h.trade_notice(notice(i=101))
        self.h.remove(self.peer)
        # Allow the coalesced wake to check current demand without waiting for its cooldown.
        self.h.next_integrity_refresh = 0
        await asyncio.wait_for(self.h.refresh_task, 0.8)
        self.assertEqual(self.p.calls, 1)


class SnapshotUpdate(unittest.IsolatedAsyncioTestCase):
    async def test_provider_markers_batch_keep_valid_and_expose_no_cancelled_price(
        self,
    ):
        with tempfile.TemporaryDirectory() as tmp:
            flags = {
                "MU": "canceled",
                "AB": "incorrect",
                "CD": "unknown",
                "EF": "corrected",
                "GH": None,
            }

            def transport(req):
                if req.url.path.endswith("calendar"):
                    return httpx.Response(
                        200,
                        json=[
                            {"date": "2025-11-28", "open": "09:30", "close": "13:00"}
                        ],
                    )
                return httpx.Response(
                    200,
                    json={
                        k: {"latestTrade": {**STD, "S": k, **({"u": v} if v else {})}}
                        for k, v in flags.items()
                    },
                )

            path = Path(tmp) / "q.db"
            db = Store(path)
            p = Providers(
                Settings(path, key="fixture", secret="fixture"),
                httpx.MockTransport(transport),
            )
            try:
                with patch("backend.providers.clock", return_value=NOW):
                    rows = await p.snapshots(flags)
                self.assertEqual(set(rows), {"EF", "GH"})
                self.assertEqual(
                    {k: v.reason for k, v in rows.rejected.items()},
                    {
                        "MU": "trade_canceled",
                        "AB": "trade_incorrect",
                        "CD": "unknown_trade_update",
                    },
                )
            finally:
                await p.close()
                db.close()
