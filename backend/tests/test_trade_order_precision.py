"""Distinct trade IDs and source time precision; no network or credentials."""

import asyncio
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

from backend.history_service import History
from backend.market import NY, instant, quote, sessions
from backend.realtime import Hub
from backend.session_quotes import SessionQuotes
from backend.storage import Store
from backend.tests.test_history_service import Provider


CAL = sessions([dict(date="2025-12-01", open="09:30", close="16:00")])
LOW = "2025-12-01T21:15:00.123456001Z"
HIGH = "2025-12-01T16:15:00.123456999-05:00"
COARSE = "2025-12-01T21:15:00.123456Z"


class OrderAcrossTransports(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = Path(self.tmp.name) / "orders.sqlite"
        self.now = instant("2025-12-01T21:30:00Z")
        self.open()

    def open(self):
        self.store = Store(self.file)
        self.p = Provider()
        self.p.cal = CAL
        self.p.cal_span = self.now.astimezone(NY).date()
        self.h = Hub(self.p, self.store, 3)
        self.h.history = History(self.store, self.p, lambda: self.now)
        self.h.session_quotes = SessionQuotes(self.store, self.p, self.h.history)
        self.peer = self.h.add()
        self.peer.symbols = ["MU"]
        self.h.confirmed = {"MU"}

    async def asyncTearDown(self):
        await self.h.close()
        self.store.close()
        self.tmp.cleanup()

    def tick(self, stamp, ident, price, kind="t", **fields):
        return dict(T=kind, S="MU", x="V", i=ident, p=price, t=stamp, **fields)

    def compact(self):
        return [
            (r["price"], r["eventTime"], r.get("eventOrder"))
            for r in self.peer.queue._queue
            if r["type"] == "trade"
        ]

    def phase(self, key="post"):
        return self.h.session_quotes.display("MU", self.now)["sessionQuotes"][key]

    async def test_two_prints_with_same_micro_advance_and_publish_individually(self):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(LOW, 91, 118))
            self.h.trade(self.tick(HIGH, 5, 120))  # reverse id ordering by design
            self.assertEqual(self.h.get("MU")["price"], 120)
            self.assertEqual(self.phase()["price"], 120)
            self.assertEqual([price for price, *_ in self.compact()], [118, 120])
            self.assertEqual(self.h.get("MU")["eventTime"], COARSE)
            self.assertEqual(
                self.compact()[-1][-1],
                {"utc": "2025-12-01T21:15:00.123456999Z", "precision": 9},
            )
            packet = [r for r in self.peer.queue._queue if r["type"] == "trade"][-1]
            self.assertNotIn("sourceEventAt", packet)
            self.assertNotIn("tradeId", packet)

    async def test_late_rest_snapshot_does_not_overwrite_reconnected_exact_ws(self):
        in_flight, release = asyncio.Event(), asyncio.Event()

        async def async_rest(symbols):
            in_flight.set()
            await release.wait()
            return {"MU": quote("MU", self.tick(LOW, 91, 118), {}, {}, CAL, self.now)}

        self.p.snapshots = async_rest
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            task = asyncio.create_task(self.h.snapshots(["MU"]))
            try:
                await in_flight.wait()
                self.h.trade(self.tick(HIGH, 5, 120))
                release.set()
                row = (await task)[0]
                self.assertEqual(row["price"], 120)
                self.assertTrue(row["isCached"])
                self.assertEqual(row["sessionQuotes"]["post"]["price"], 120)
            finally:
                release.set()
                await task

    async def test_exact_same_time_or_coarse_id_collision_does_not_guess_order(self):
        alias = "2025-12-01T16:15:00.123456001-05:00"
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(LOW, 1, 118))
            self.h.trade(self.tick(alias, 88, 133))
            overlap = quote("MU", self.tick(COARSE, 99, 143), {}, {}, CAL, self.now)
            self.h.save(overlap)
            self.assertEqual(self.h.get("MU")["price"], 118)
            self.assertEqual(self.phase()["price"], 118)
            self.assertEqual(len(self.compact()), 1)
            self.h.trade(self.tick(HIGH, 100, 118))
            self.assertEqual(self.h.get("MU")["tradeId"], 100)
            self.assertEqual(
                len(self.compact()), 2
            )  # same price; different accepted identity

    async def test_sqlite_restart_retains_transport_order_and_distinct_phase(self):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick("2025-12-01T20:59:00.321123123Z", 30, 115))
            self.h.trade(self.tick(HIGH, 4, 120))
            await self.h.close()
            self.store.close()
            self.open()
            self.h.trade(self.tick(LOW, 99, 118))
            self.h.trade(self.tick("2025-12-01T20:59:00.321123999Z", 31, 117))
            self.assertEqual(self.h.get("MU")["price"], 120)
            self.assertEqual(self.phase()["price"], 120)
            self.assertEqual(self.phase("regular")["price"], 117)
            self.assertEqual(len(self.compact()), 0)

    async def test_late_cancel_and_correction_are_id_specific(self):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(HIGH, 77, 120))
            self.h.trade(self.tick(LOW, 88, 118))
            args = dict(S="MU", x="V", t="2025-12-01T21:16:00.000000999Z")
            self.h.trade_notice(dict(T="x", a="C", i=88, **args))
            self.assertEqual(self.h.get("MU")["price"], 120)
            self.assertEqual(self.phase()["price"], 120)
            hold = self.h.history.db.pending("MU", "2025-12-01", "2025-12-01")
            self.assertTrue(any(v["rejected_price"] == 118 for v in hold))
            self.h.trade_notice(dict(T="c", oi=77, ci=78, **args))
            self.assertIsNone(self.h.get("MU"))
            self.assertIsNone(self.phase())
            self.h.trade(self.tick(HIGH, 77, 130))
            self.assertIsNone(self.h.get("MU"))
            self.h.trade(
                self.tick("2025-12-01T21:15:00.123456777Z", 78, 119, u="corrected")
            )
            self.assertEqual(self.h.get("MU")["price"], 119)
            self.assertEqual(self.phase()["price"], 119)
            self.assertGreater(self.h.get("MU")["quoteRevision"], 1)

    async def test_explicit_same_identity_correction_is_not_an_ambiguous_trade_tie(
        self,
    ):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(HIGH, 5, 120))
            wrong = quote(
                "MU", self.tick(HIGH, 7, 168, u="corrected"), {}, {}, CAL, self.now
            )
            self.assertEqual(self.h.save(wrong)["price"], 120)
            self.assertEqual(self.phase()["price"], 120)
            real = quote(
                "MU", self.tick(HIGH, 5, 121, u="corrected"), {}, {}, CAL, self.now
            )
            self.assertEqual(self.h.save(real)["price"], 121)
            self.assertTrue(self.phase()["eventOrder"]["sameExecutionCorrected"])
            self.assertEqual(self.phase()["price"], 121)
            await self.h.close()
            self.store.close()
            self.open()
            self.assertEqual(self.h.get("MU")["price"], 121)
            self.assertTrue(self.h.get("MU")["sameExecutionCorrection"])
            self.assertEqual(self.phase()["price"], 121)
            self.h.trade(self.tick(HIGH, 5, 120))
            self.assertEqual(self.h.get("MU")["price"], 121)
            self.assertEqual(self.phase()["price"], 121)

    async def test_newer_buffered_phase_withdrawal_keeps_older_durable_value_hidden(
        self,
    ):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(LOW, 91, 118))
            self.h.flush()
            self.h.trade(self.tick(HIGH, 5, 120))
            self.assertEqual(self.phase()["price"], 120)
            self.h.trade_notice(
                dict(T="x", S="MU", x="V", i=5, a="C", t="2025-12-01T21:16:00Z")
            )

            def withheld():
                info = self.h.session_quotes.display("MU", self.now)
                return info["sessionQuotes"]["post"] is None and (
                    info["sessionQuoteStatus"]["post"] == "trade_reverification_pending"
                )

            self.assertTrue(withheld())
            self.h.flush()
            self.assertTrue(withheld())
            await self.h.close()
            self.store.close()
            self.open()
            self.assertTrue(withheld())
            self.h.trade(self.tick("2025-12-01T21:15:00.123456777Z", 6, 119))
            self.assertEqual(self.phase()["price"], 119)

    async def test_legacy_row_has_no_manufactured_digit_and_can_refine_same_execution(
        self,
    ):
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            old = quote("MU", self.tick(COARSE, 5, 120), {}, {}, CAL, self.now)
            old.pop("sourceEventAt")
            self.h.save(old)
            self.h.flush()
            self.h.trade(self.tick(HIGH, 777, 160))
            self.assertEqual(self.h.get("MU")["price"], 120)
            self.assertIsNone(self.phase().get("eventOrder"))
            self.h.trade(self.tick(LOW, 5, 120))
            self.assertEqual(self.h.get("MU")["tradeId"], 5)
            self.assertEqual(self.phase()["eventOrder"]["precision"], 9)
            self.h.trade(self.tick(HIGH, 4, 122))
            self.assertEqual(self.phase()["price"], 122)
            self.h.flush()
            self.assertTrue(self.store.quote("MU")["sourceEventAt"].endswith("-05:00"))

    async def test_snapshot_old_cancel_same_micro_leaves_newer_distinct_quote_live(
        self,
    ):
        from backend.trade_integrity import Rejected, SnapshotBatch, ref

        self.now = instant("2025-12-01T21:16:00Z")
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(HIGH, 5, 120))
            before = instant(LOW)
            q = SnapshotBatch()
            q.rejected["MU"] = Rejected(
                ref("MU", "V", 91, before), before, "trade_canceled", 118, LOW
            )

            async def latest(symbols):
                return q

            self.p.snapshots = latest
            observed = (await self.h.snapshots(["MU"]))[0]
            self.assertEqual(observed["price"], 120)
            self.assertNotIn("error", observed)
            self.assertTrue(observed["isCached"])
            self.assertFalse(observed["isStale"])
            self.assertEqual(observed["sessionQuotes"]["post"]["price"], 120)

    async def test_additive_migration_keeps_v3_session_and_original_identity(self):
        from backend.session_quotes import SCHEMA

        legacy = Store(Path(self.tmp.name) / "v3.sqlite")
        try:
            # Exact prior SQL layout and version, including a known original ID.
            legacy.db.execute(SCHEMA)
            legacy.db.execute("INSERT INTO schema_migrations VALUES(3)")
            legacy.db.execute(
                "INSERT INTO iex_session_quotes VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    "MU",
                    "2025-12-01",
                    "post",
                    "alpaca",
                    "iex",
                    "USD",
                    COARSE,
                    118,
                    "V",
                    91,
                ),
            )
            columns = {
                r["name"]
                for r in legacy.db.execute("PRAGMA table_info(iex_session_quotes)")
            }
            self.assertNotIn("source_event_at", columns)
            book = SessionQuotes(legacy, self.p, None)
            self.assertEqual(
                legacy.db.execute(
                    "SELECT max(version) FROM schema_migrations"
                ).fetchone()[0],
                4,
            )
            old = book.display("MU", self.now)["sessionQuotes"]["post"]
            self.assertEqual(old["price"], 118)
            self.assertNotIn("eventOrder", old)
            book.record(
                quote("MU", self.tick(HIGH, 5, 120), {}, {}, CAL, self.now), self.now
            )
            self.assertEqual(
                book.display("MU", self.now)["sessionQuotes"]["post"]["price"], 118
            )
            book.record(
                quote("MU", self.tick(LOW, 91, 118), {}, {}, CAL, self.now), self.now
            )
            book.record(
                quote("MU", self.tick(HIGH, 5, 120), {}, {}, CAL, self.now), self.now
            )
            book.flush()
            row = legacy.db.execute(
                "SELECT price,trade_id,source_event_at FROM iex_session_quotes"
            ).fetchone()
            self.assertEqual(tuple(row), (120, 5, HIGH))
        finally:
            legacy.close()

    async def test_future_in_same_microsecond_is_not_yet_an_observation(self):
        self.now = instant(COARSE)
        with patch("backend.realtime.clock", side_effect=lambda: self.now):
            self.h.trade(self.tick(HIGH, 5, 120))
            self.assertIsNone(self.h.get("MU"))
            self.assertIsNone(self.phase())


class SourceTimestamp(unittest.TestCase):
    def test_valid_offset_fraction_and_adjacent_intervals(self):
        from backend.trade_time import event_window, ordering, parse_execution

        upper = parse_execution("2025-12-02T02:45:00.123456999+05:30")
        lower = parse_execution(LOW)
        self.assertEqual(
            upper.public(),
            {"utc": "2025-12-01T21:15:00.123456999Z", "precision": 9},
        )
        self.assertEqual(upper.display, lower.display)
        self.assertEqual(ordering(lower, upper), -1)
        self.assertEqual(ordering(upper, lower), 1)
        self.assertEqual(ordering(upper, event_window(COARSE)), 0)
        short = parse_execution("2025-12-01T21:15:00.1234568Z")
        self.assertEqual(short.precision, 7)
        self.assertEqual(ordering(short, upper), -1)
        middle = parse_execution("2025-12-01T21:15:00.123456801Z")
        self.assertEqual(ordering(short, middle), 0)
        no_fraction = parse_execution("2025-12-01T21:15:00Z")
        self.assertEqual(no_fraction.precision, 0)
        self.assertEqual(ordering(no_fraction, upper), 0)

    def test_out_of_contract_timestamp_does_not_mint_precision(self):
        from backend.trade_time import original_window, parse_execution

        for raw in (
            "2025-12-01 21:15:00.123456789Z",
            "2025-12-01T21:15:00.1234567891Z",
            "2025-12-01T21:15:00.123456789-00:00",
            "2025-12-01T21:15:00.123456789+25:14",
            "2025-12-01T21:15:00.123456789",
            "2025-12-01T21:15:00.123456789-05:99",
            "2025-12-01T21:15:60.123456789Z",
            "2025-02-30T21:15:00.123456789Z",
        ):
            with self.subTest(raw=raw):
                self.assertIsNone(parse_execution(raw))
        self.assertIsNone(original_window(COARSE, "2025-12-01T21:15:01.123456789Z"))
