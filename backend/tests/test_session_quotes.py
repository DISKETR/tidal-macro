"""Synthetic IEX session inputs exercise venue and per-day boundaries, never credentials."""

import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from backend.history_service import History, plan
from backend.market import NY, instant, iso, sessions, quote
from backend.session_quotes import SessionQuotes, phase_at
from backend.realtime import Hub
from backend.storage import Store
from backend.tests.test_history_service import Provider, record

CAL = sessions(
    [
        dict(date="2025-11-25", open="09:30", close="16:00"),
        dict(date="2025-11-26", open="09:30", close="16:00"),
        dict(date="2025-11-28", open="09:30", close="13:00"),
        dict(date="2025-12-01", open="09:30", close="16:00"),
        dict(date="2025-12-02", open="09:30", close="16:00"),
        dict(date="2025-03-07", open="09:30", close="16:00"),
        dict(date="2025-03-10", open="09:30", close="16:00"),
    ]
)


class SessionTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = Path(self.tmp.name) / "watch.sqlite"
        self.store = Store(self.file)
        self.p = Provider()
        self.p.cal = CAL
        self.now = instant("2025-12-01T21:50:00Z")
        self.p.cal_span = self.now.astimezone(NY).date()
        self.hist = History(self.store, self.p, lambda: self.now)
        self.book = SessionQuotes(self.store, self.p, self.hist)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def tick(self, t, price, x="V", symbol="MU", **kw):
        q = quote(
            symbol,
            {"t": t, "p": price, "x": x, "i": int(instant(t).timestamp() * 1_000_000)},
            {},
            {},
            CAL,
            self.now,
        )
        q.update(**kw)
        return q

    def write_bars(self, date, s="MU", c=12, t=None):
        day = dt.date.fromisoformat(date)
        close = CAL[day][1]
        w = plan(s, "1D", close, CAL, day)
        self.hist.db.observe(
            w,
            iso(self.now),
            [dict(record(t or iso(close - dt.timedelta(minutes=1))), close=c)],
            full_correction=True,
        )

    def test_dst_early_close_and_calendar_dates(self):
        cases = [
            ("2025-03-07T12:59:59Z", None),
            ("2025-03-07T13:00:00Z", "pre"),
            ("2025-03-10T12:00:00Z", "pre"),
            ("2025-03-10T13:30:00Z", "regular"),
            ("2025-03-10T20:00:00Z", "post"),
            ("2025-03-10T21:00:00Z", None),
            ("2025-11-27T15:00:00Z", None),
            ("2025-11-28T17:59:59Z", "regular"),
            ("2025-11-28T18:00:00Z", None),
            ("2025-12-01T20:59:59Z", "regular"),
            ("2025-12-01T21:00:00Z", "post"),
            ("2025-12-01T22:00:00Z", None),
        ]
        for time, kind in cases:
            with self.subTest(time=time):
                self.assertEqual(phase_at(instant(time), CAL), kind)
        self.now = instant("2025-11-27T15:00:00Z")
        self.p.cal_span = self.now.astimezone(NY).date()
        holiday = self.book.display("MU", self.now)
        self.assertEqual(
            (holiday["sessionDate"], holiday["sessionDateBasis"]),
            ("2025-11-26", "previous_calendar_session"),
        )
        self.now = instant("2025-11-28T20:50:00Z")
        self.p.cal_span = self.now.astimezone(NY).date()
        self.book.record(self.tick("2025-11-28T18:20:00Z", 110), self.now)
        half = self.book.display("MU", self.now)
        self.assertEqual(
            half["sessionQuoteStatus"]["post"], "special_session_window_unverified"
        )
        self.assertIsNone(half["sessionQuotes"]["post"])

    def test_same_day_scoping_and_different_comparison_basis(self):
        for t, price in [
            ("2025-12-01T13:10:00Z", 105),
            ("2025-12-01T20:58:00Z", 115),
            ("2025-12-01T21:15:00Z", 125),
        ]:
            self.book.record(self.tick(t, price), self.now)
        self.write_bars("2025-11-28", c=100)
        self.write_bars("2025-12-01", c=120)
        display = self.book.display("MU", self.now)["sessionQuotes"]
        self.assertEqual(
            {k: display[k]["price"] for k in display},
            {"regular": 115, "pre": 105, "post": 125},
        )
        self.assertEqual(display["pre"]["baselineDate"], "2025-11-28")
        self.assertEqual(display["pre"]["change"], 5)
        self.assertEqual(display["regular"]["change"], 15)
        self.assertEqual(display["post"]["baselineDate"], "2025-12-01")
        self.assertEqual(display["post"]["baselinePrice"], 120)
        self.assertEqual(display["post"]["change"], 5)
        self.now = instant("2025-12-02T13:01:00Z")
        self.p.cal_span = self.now.astimezone(NY).date()
        tomorrow = self.book.display("MU", self.now)
        self.assertEqual(tomorrow["sessionDate"], "2025-12-02")
        self.assertEqual(
            tomorrow["sessionQuotes"], dict.fromkeys(("regular", "pre", "post"))
        )

    def test_refuses_unknown_stale_and_outside_iex(self):
        for t, kw in [
            # The raw parser now drops Q. Exercise the session book's
            # independent check by injecting a conflicting normalized row.
            ("2025-12-01T13:10:00Z", dict(tradeExchange="Q", venueCode="Q")),
            ("2025-12-01T21:02:00Z", dict(feed="sip")),
            ("2025-12-01T21:03:00Z", dict(isMock=True)),
            ("2025-12-01T12:59:59Z", {}),
            ("2025-12-01T22:00:00Z", {}),
            ("2025-12-01T21:54:00Z", {}),
        ]:
            self.book.record(self.tick(t, 150, **kw), self.now)
        self.assertFalse(self.book.pending)
        self.store.save_assets([("MU", "fixture", "OTC")], iso(self.now))
        self.book.record(self.tick("2025-12-01T21:08:00Z", 125), self.now)
        d = self.book.display("MU", self.now)
        self.assertEqual(d["sessionQuoteStatus"]["post"], "unsupported_iex_instrument")
        self.assertIsNone(d["sessionQuotes"]["post"])
        self.p.cal_span = dt.date(2025, 11, 28)
        self.assertTrue(
            all(
                v == "calendar_unavailable"
                for v in self.book.display("MU", self.now)[
                    "sessionQuoteStatus"
                ].values()
            )
        )

    def test_no_comparison_on_partial_or_old_bar_near_close(self):
        self.book.record(self.tick("2025-12-01T20:57:00Z", 120), self.now)
        self.book.record(self.tick("2025-12-01T21:08:00Z", 125), self.now)

        def get():
            return self.book.display("MU", self.now)["sessionQuotes"]["post"]

        pending = get()
        self.assertEqual(pending["baselineKind"], "iex_provisional_last_regular_trade")
        self.assertEqual(
            pending["comparisonUnavailableReason"], "baseline_not_reconciled"
        )
        self.assertIsNone(pending["change"])
        self.write_bars("2025-12-01", c=99, t="2025-12-01T17:00:00Z")
        old = get()
        self.assertEqual(
            old["comparisonUnavailableReason"], "baseline_not_near_regular_close"
        )
        self.assertIsNone(old["changePercent"])

    async def test_persistence_and_out_of_order_no_latest_quote_regression(self):
        h = Hub(self.p, self.store, 3)
        h.session_quotes = self.book
        peer = h.add()
        peer.symbols = ["MU"]
        h.confirmed = {"MU"}
        try:
            with patch("backend.realtime.clock", return_value=self.now):
                h.trade(
                    {"S": "MU", "i": 1, "p": 125, "t": "2025-12-01T21:15:00Z", "x": "V"}
                )
                h.trade(
                    {"S": "MU", "i": 2, "p": 115, "t": "2025-12-01T20:58:00Z", "x": "V"}
                )
                h.trade(
                    {"S": "MU", "i": 3, "p": 111, "t": "2025-12-01T20:57:00Z", "x": "V"}
                )
                self.assertEqual(h.get("MU")["price"], 125)
                self.assertEqual(
                    sum(x["type"] == "trade" for x in peer.queue._queue), 1
                )
            self.book.flush()
        finally:
            await h.close()
        self.store.close()
        self.store = Store(self.file)
        self.hist = History(self.store, self.p, lambda: self.now)
        self.book = SessionQuotes(self.store, self.p, self.hist)
        p = self.book.display("MU", self.now)["sessionQuotes"]
        self.assertEqual((p["regular"]["price"], p["post"]["price"]), (115, 125))
        self.assertEqual(
            self.store.db.execute(
                "SELECT max(version) FROM schema_migrations"
            ).fetchone()[0],
            3,
        )

    async def test_regular_revoke_does_not_remove_verified_post_or_pre_observation(
        self,
    ):
        h = Hub(self.p, self.store, 3)
        h.history = self.hist
        h.session_quotes = self.book
        peer = h.add()
        peer.symbols = ["MU"]
        h.confirmed = {"MU"}
        try:
            with patch("backend.realtime.clock", return_value=self.now):
                for i, price, t in [
                    (1, 105, "2025-12-01T13:10:00Z"),
                    (2, 119, "2025-12-01T20:59:11Z"),
                    (3, 125, "2025-12-01T21:15:00Z"),
                ]:
                    h.trade(dict(T="t", S="MU", x="V", i=i, p=price, t=t))
                self.write_bars("2025-11-28", c=100)
                self.write_bars("2025-12-01", c=119)
                self.assertEqual(
                    self.book.display("MU", self.now)["sessionQuotes"]["post"][
                        "change"
                    ],
                    6,
                )
                h.flush()
                self.now += dt.timedelta(seconds=10)
            with patch("backend.realtime.clock", return_value=self.now):
                h.trade_notice(
                    dict(T="x", S="MU", x="V", i=2, a="C", p=119, t=iso(self.now))
                )
                self.assertEqual(h.get("MU")["price"], 125)
                self.assertIsNone(h.integrity.packet("MU"))
                case = self.book.display("MU", self.now)
                self.assertEqual(
                    case["sessionQuoteStatus"]["regular"],
                    "trade_reverification_pending",
                )
                self.assertIsNone(case["sessionQuotes"]["regular"])
                self.assertEqual(case["sessionQuotes"]["pre"]["change"], 5)
                self.assertEqual(case["sessionQuotes"]["post"]["price"], 125)
                self.assertIsNone(case["sessionQuotes"]["post"]["change"])
                self.assertEqual(
                    case["sessionQuotes"]["post"]["comparisonUnavailableReason"],
                    "baseline_reverification_pending",
                )
                push = [
                    r
                    for r in peer.queue._queue
                    if r["type"] == "snapshot" and "sessionQuotesAt" in r["items"][0]
                ]
                self.assertTrue(push)
        finally:
            await h.close()
        self.store.close()
        self.store = Store(self.file)
        self.hist = History(self.store, self.p, lambda: self.now)
        self.book = SessionQuotes(self.store, self.p, self.hist)
        persisted = self.book.display("MU", self.now)
        self.assertEqual(
            persisted["sessionQuoteStatus"]["regular"], "trade_reverification_pending"
        )
        self.assertEqual(persisted["sessionQuotes"]["post"]["price"], 125)
        revised = self.tick("2025-12-01T20:59:11Z", 118, tradeId=4)
        self.book.record(revised, self.now)
        self.book.flush()
        self.assertEqual(
            self.book.display("MU", self.now)["sessionQuotes"]["regular"]["price"], 118
        )

    async def test_unknown_previous_close_shields_post_and_next_pre_until_ohlc_evidence(
        self,
    ):
        self.book.record(self.tick("2025-12-01T20:58:00Z", 120), self.now)
        self.book.record(self.tick("2025-12-01T21:15:00Z", 125), self.now)
        self.write_bars("2025-12-01", c=120)
        self.hist.record_trade_review("MU", "2025-12-01", "V:777", self.now)
        post = self.book.display("MU", self.now)["sessionQuotes"]["post"]
        self.assertEqual(post["price"], 125)
        self.assertIsNone(post["baselinePrice"])
        self.assertEqual(
            post["comparisonUnavailableReason"], "baseline_reverification_pending"
        )
        self.now = instant("2025-12-02T13:50:00Z")
        self.p.cal_span = self.now.astimezone(NY).date()
        self.book.record(self.tick("2025-12-02T13:15:00Z", 118), self.now)
        prev = dt.date(2025, 12, 1)
        self.hist.record_trade_review(
            "MU", str(prev), "V:777", self.now, instant("2025-12-01T20:59:13Z"), 123
        )
        self.now += dt.timedelta(seconds=1)
        raw = dict(
            record("2025-12-01T20:59:00Z"), open=119, high=123, low=116, close=120
        )

        async def provider(*unused):
            return [raw]

        self.p.history_bars = provider
        chart = await self.hist.get("MU", "1D", prev)
        self.assertTrue(chart["historyIntegrityPending"])
        pre = self.book.display("MU", self.now)["sessionQuotes"]["pre"]
        self.assertEqual(pre["price"], 118)
        self.assertIsNone(pre["changePercent"])
        self.assertEqual(
            pre["comparisonUnavailableReason"], "baseline_reverification_pending"
        )
        self.now += dt.timedelta(seconds=121)
        raw["high"] = 121
        self.assertFalse(
            (await self.hist.get("MU", "1D", prev))["historyIntegrityPending"]
        )
        fixed = self.book.display("MU", self.now)["sessionQuotes"]["pre"]
        self.assertEqual(
            (fixed["price"], fixed["baselinePrice"], fixed["change"]), (118, 120, -2)
        )
        self.assertEqual(fixed["baselineDate"], "2025-12-01")
        self.assertEqual(fixed["tradingDate"], "2025-12-02")

    def test_schema_three_legacy_observations_without_ids_stay_unverified(self):
        from backend.session_quotes import SCHEMA

        with tempfile.TemporaryDirectory() as tmp:
            other = Store(Path(tmp) / "prior.sqlite")
            try:
                other.db.execute(
                    SCHEMA.replace(" trade_exchange TEXT, trade_id INTEGER,", "")
                )
                at = iso(instant("2025-12-01T21:15:00Z"))
                other.db.execute(
                    "INSERT INTO iex_session_quotes VALUES(?,?,?,?,?,?,?,?)",
                    ("MU", "2025-12-01", "post", "alpaca", "iex", "USD", at, 777),
                )
                self.p.cal_span = self.now.astimezone(NY).date()
                h = History(other, self.p, lambda: self.now)
                book = SessionQuotes(other, self.p, h)
                initial = book.display("MU", self.now)
                self.assertEqual(
                    initial["sessionQuoteStatus"]["post"], "unverified_trade_identity"
                )
                self.assertIsNone(initial["sessionQuotes"]["post"])
                book.record(self.tick("2025-12-01T21:15:00Z", 121), self.now)
                book.flush()
                self.assertEqual(
                    book.display("MU", self.now)["sessionQuotes"]["post"]["price"], 121
                )
            finally:
                other.close()
