"""Isolated synthetic IEX observations and actual durable SQLite transaction boundaries."""

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from backend.history_service import History
from backend.market import NY, instant, quote
from backend.realtime import Hub
from backend.session_quotes import SessionQuotes
from backend.storage import Store
from backend.tests.test_history_service import Provider
from backend.tests.test_session_quotes import CAL

LOW = "2025-12-01T21:15:00.953123001Z"
HIGH = "2025-12-01T21:15:00.953124999Z"
SAME = "2025-12-02T06:15:00.953124999+09:00"


class QuoteAtomicity(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.file = Path(self.tmp.name) / "watch.sqlite"
        self.store = Store(self.file)
        self.addCleanup(self.store.close)
        self.now = instant("2025-12-01T21:15:17Z")
        self.provider = Provider()
        self.provider.cal = CAL
        self.provider.cal_span = self.now.astimezone(NY).date()
        self.hub = Hub(self.provider, self.store, 3)
        self.hub.history = History(self.store, self.provider, lambda: self.now)
        self.hub.session_quotes = SessionQuotes(
            self.store, self.provider, self.hub.history
        )
        self.peer = self.hub.add()
        self.peer.symbols = ["MU"]
        self.hub.confirmed = {"MU"}
        fake_clock = patch("backend.realtime.clock", return_value=self.now)
        fake_clock.start()
        self.addCleanup(fake_clock.stop)

    def tick(self, t, ident, price, s="MU", **extras):
        data = dict(T="t", S=s, t=t, i=ident, p=price, x="V", **extras)
        return quote(s, data, {}, {}, CAL, self.now)

    def durable(self, s="MU"):
        with closing(sqlite3.connect(self.file)) as db:
            top = db.execute("SELECT body FROM quotes WHERE symbol=?", (s,)).fetchone()
            post = db.execute(
                "SELECT price,trade_id FROM iex_session_quotes WHERE symbol=? AND phase='post'",
                (s,),
            ).fetchone()
            rev = db.execute(
                "SELECT revision,reason FROM quote_integrity WHERE symbol=?", (s,)
            ).fetchone()
            held = db.execute(
                "SELECT COUNT(*) FROM history_trade_review WHERE symbol=?", (s,)
            ).fetchone()[0]
            assert (
                db.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
                == 3
            )
        return json.loads(top[0])["price"] if top else None, post, rev, held

    def init_buffer(self):
        self.hub.save(self.tick(LOW, 944, 118))
        self.hub.save(self.tick(LOW, 77, 42, s="AMD"))
        self.hub.flush()
        self.hub.save(self.tick(HIGH, 7, 120))
        assert self.durable() == (118, (118, 944), None, 0)

    def cancel(self):
        self.hub.trade_notice(
            dict(T="x", S="MU", x="V", t="2025-12-01T21:15:08Z", i=7, a="C")
        )

    def deny_refresh(self):
        self.hub.refresh_needed.clear()
        self.hub.refresh_task = type("ExistingTask", (), {"done": lambda _: False})()
        self.addCleanup(self.hub.refresh_needed.clear)

    def test_withdrawal_durable_at_external_notification(self):
        self.init_buffer()
        self.deny_refresh()
        emit = self.peer.emit
        confirmed = []

        def verify(frame):
            if any(i.get("invalidateQuote") for i in frame.get("items", [])):
                self.assertEqual(
                    self.durable(), (None, (120, 7), (1, "trade_canceled"), 1)
                )
                self.assertEqual(self.durable("AMD"), (42, (42, 77), None, 0))
                confirmed.append(frame)
            emit(frame)

        with patch.object(self.peer, "emit", side_effect=verify):
            self.cancel()
        self.assertEqual(len(confirmed), 1)
        self.assertIsNone(confirmed[0]["items"][0]["sessionQuotes"]["post"])
        self.assertEqual(
            confirmed[0]["items"][0]["sessionQuoteStatus"]["post"],
            "trade_reverification_pending",
        )

    def test_withdrawal_sql_before_commit_rolls_back_every_effect(self):
        self.init_buffer()
        phase = self.hub.session_quotes.write_pending

        def cut():
            phase()
            self.assertTrue(self.store.db.in_transaction)
            raise OSError("synthetic cut before commit")

        with patch.object(self.hub.session_quotes, "write_pending", side_effect=cut):
            with self.assertRaises(OSError):
                self.cancel()
        self.assertEqual(self.durable(), (118, (118, 944), None, 0))
        self.assertEqual(self.peer.seq, 1)  # only initial connection status
        self.deny_refresh()
        self.cancel()
        self.assertEqual(self.durable(), (None, (120, 7), (1, "trade_canceled"), 1))

    def test_clean_later_identity_recovery_must_commit_before_ack(self):
        self.init_buffer()
        self.deny_refresh()
        self.cancel()
        self.hub.save(self.tick(HIGH, 7, 120))
        self.assertEqual(self.durable(), (None, (120, 7), (1, "trade_canceled"), 1))
        alternative = self.tick(LOW, 31, 117)
        with patch.object(self.store, "write_quotes", side_effect=OSError("cut")):
            with self.assertRaises(OSError):
                self.hub.save(alternative)
        self.assertEqual(self.durable(), (None, (120, 7), (1, "trade_canceled"), 1))
        self.assertIsNone(self.hub.get("MU"))
        self.hub.save(alternative)
        self.assertEqual(self.durable(), (117, (117, 31), (2, None), 1))

    def test_ambiguous_legacy_correction_cannot_split_last_from_phase(self):
        self.init_buffer()
        self.hub.flush()
        self.hub.save(self.tick(SAME, 7, 120.5, u="corrected"))
        self.assertEqual(
            self.durable(), (None, (120, 7), (1, "trade_corrected_pending"), 1)
        )
        self.hub.save(self.tick(HIGH, 7, 120))
        self.assertIsNone(self.hub.get("MU"))
        self.assertIsNone(self.hub.session_control("MU")["sessionQuotes"]["post"])

    def test_ambiguous_old_regular_trade_does_not_hide_trusted_latest_post(self):
        reg = "2025-12-01T20:59:00.125125555Z"
        self.hub.save(self.tick(reg, 8, 114))
        self.hub.save(self.tick(HIGH, 7, 120))
        self.hub.flush()
        self.hub.save(self.tick(reg, 8, 114.5, u="corrected"))
        self.assertEqual(self.hub.get("MU")["price"], 120)
        scope = self.hub.session_control("MU")
        self.assertIsNone(scope["sessionQuotes"]["regular"])
        self.assertEqual(scope["sessionQuotes"]["post"]["price"], 120)
        self.assertEqual(self.durable(), (120, (120, 7), None, 1))

    def test_exact_price_repeat_with_provider_correction_flag_is_not_withheld(self):
        self.init_buffer()
        self.hub.flush()
        again = self.hub.save(self.tick(SAME, 7, 120, u="corrected"))
        self.assertEqual(again["price"], 120)
        self.assertEqual(self.durable(), (120, (120, 7), None, 0))

    def test_same_microsecond_different_identity_does_not_replace_top_or_phase(self):
        self.init_buffer()
        self.hub.flush()
        other = self.hub.save(self.tick(SAME, 8, 121, u="corrected"))
        earlier = self.hub.save(self.tick("2025-12-01T21:15:00.953124444Z", 9, 122))
        self.assertEqual((other["price"], earlier["price"]), (120, 120))
        self.assertEqual(self.durable(), (120, (120, 7), None, 0))
