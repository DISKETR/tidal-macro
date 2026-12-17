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
        q = quote(symbol, {"t": t, "p": price, "x": x}, {}, {}, CAL, self.now)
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
            ("2025-12-01T13:10:00Z", dict(x="Q")),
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
                h.trade({"S": "MU", "p": 125, "t": "2025-12-01T21:15:00Z", "x": "V"})
                h.trade({"S": "MU", "p": 115, "t": "2025-12-01T20:58:00Z", "x": "V"})
                h.trade({"S": "MU", "p": 111, "t": "2025-12-01T20:57:00Z", "x": "V"})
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
