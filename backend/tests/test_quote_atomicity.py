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
from backend.trade_integrity import quote_ref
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

    def seed_legacy_conflict(self):
        self.init_buffer()
        self.hub.flush()
        # This is the persisted shape generated by the old implementation:
        # the explicit REST correction changed the top but not the phase.
        q = self.tick(SAME, 7, 120.50, u="corrected")
        self.store.write_quotes([q])
        self.hub.quotes.clear()
        self.assertEqual(self.durable(), (120.5, (120, 7), None, 0))

    def test_proved_legacy_pair_is_withheld_before_using_cached_provider_price(self):
        self.seed_legacy_conflict()
        early = self.tick("2025-12-01T20:59:00.125125555Z", 9, 114)
        self.assertTrue(self.hub.session_quotes.record(early, self.now))
        self.hub.session_quotes.flush()
        self.hub.quarantine_legacy_pair("MU")
        self.assertEqual(
            self.durable(), (120.5, (120, 7), (1, "trade_corrected_pending"), 0)
        )
        self.assertIsNone(self.hub.get("MU"))
        post = self.hub.session_control("MU")
        self.assertIsNone(post["sessionQuotes"]["post"])
        self.assertEqual(post["sessionQuotes"]["regular"]["price"], 114)
        hold = self.store.db.execute(
            "SELECT minute_at,rejected_price FROM history_trade_review WHERE symbol='MU'"
        ).fetchone()
        self.assertIsNone(hold)
        reread = Store(self.file)
        self.addCleanup(reread.close)
        hub = Hub(self.provider, reread, 3)
        hub.session_quotes = SessionQuotes(reread, self.provider, None)
        hub.quarantine_legacy_pair("MU")
        self.assertEqual(hub.integrity.state("MU"), (1, "trade_corrected_pending"))
        self.assertIsNone(hub.save(self.tick(HIGH, 7, 120)))
        trusted = hub.save(self.tick(HIGH, 10, 121))
        self.assertEqual(trusted["price"], 121)
        self.assertEqual(
            hub.session_control("MU")["sessionQuotes"]["post"]["price"], 121
        )
        self.assertEqual(self.durable(), (121, (121, 10), (2, None), 0))

    def test_guard_does_not_guess_at_other_scope_or_agreeing_prices(self):
        self.seed_legacy_conflict()
        cases = (
            ("trading_day='2025-11-28'", (120, 7)),
            ("trade_exchange='Q'", (120, 7)),
            ("trade_id=99", (120, 99)),
            ("source='other'", (120, 7)),
            ("feed='other'", (120, 7)),
            ("currency='CAD'", (120, 7)),
            ("price=120.5", (120.5, 7)),
            ("event_at='2025-12-01T21:15:00.953001Z'", (120, 7)),
        )
        for update, expected in cases:
            with self.subTest(update=update):
                self.hub.legacy_checked.clear()
                self.store.db.execute(
                    f"UPDATE iex_session_quotes SET {update} WHERE symbol='MU'"
                )
                self.hub.quarantine_legacy_pair("MU")
                self.assertEqual(self.durable(), (120.5, expected, None, 0))
                self.store.db.execute(
                    """UPDATE iex_session_quotes SET trading_day='2025-12-01',
                    trade_exchange='V',trade_id=7,source='alpaca',feed='iex',currency='USD',
                    price=120,event_at=? WHERE symbol='MU'""",
                    (self.tick(HIGH, 7, 120)["eventTime"],),
                )

    def test_old_unattributable_withdrawal_does_not_erase_other_valid_slot(self):
        self.init_buffer()
        # Old behavior committed a tombstone but had not flushed the newer slot.
        self.hub.integrity.mark(
            "MU", quote_ref(self.tick(HIGH, 7, 120)), "trade_canceled", True
        )
        self.hub.session_quotes.pending.clear()
        self.hub.quarantine_legacy_pair("MU")
        self.assertEqual(self.durable(), (None, (118, 944), (1, "trade_canceled"), 0))

    def test_temporarily_future_legacy_pair_is_not_marked_checked(self):
        self.seed_legacy_conflict()
        backwards = instant("2025-12-01T21:15:00.500000Z")
        with patch("backend.realtime.clock", return_value=backwards):
            self.assertIsNone(self.hub.get("MU"))
            self.hub.quarantine_legacy_pair("MU")
            self.assertNotIn("MU", self.hub.legacy_checked)
            self.assertEqual(self.durable(), (120.5, (120, 7), None, 0))
        self.hub.quarantine_legacy_pair("MU")
        self.assertEqual(
            self.durable(), (120.5, (120, 7), (1, "trade_corrected_pending"), 0)
        )
        self.assertIsNone(self.hub.get("MU"))
        self.assertIsNone(self.hub.session_control("MU")["sessionQuotes"]["post"])
