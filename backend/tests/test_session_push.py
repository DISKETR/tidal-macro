"""Bounded local phase updates: no HTTP data provider requests are made."""

import asyncio
import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from backend.config import Settings
from backend.history_service import History
from backend.market import NY, instant, iso, sessions
from backend.providers import Providers
from backend.realtime import Hub
from backend.session_quotes import SessionQuotes
from backend.storage import Store


class SessionPush(unittest.IsolatedAsyncioTestCase):
    async def test_burst_and_silence_phase_change_then_independent_withdrawal(self):
        with tempfile.TemporaryDirectory() as folder:
            cfg = Settings(Path(folder) / "test.sqlite")
            store = Store(cfg.database)
            p = Providers(cfg)
            now = [instant("2025-12-01T14:29:59Z")]
            p.cal_span = now[0].astimezone(NY).date()
            p.cal = sessions([dict(date="2025-12-01", open="09:30", close="16:00")])
            h = Hub(p, store, 30)
            hist = History(store, p, lambda: now[0])
            h.history = hist
            h.session_quotes = SessionQuotes(store, p, hist)
            watcher = h.add()
            watcher.symbols = ["MU"]
            other = h.add()
            other.symbols = ["ZZ"]
            h.confirmed = {"MU", "ZZ"}
            h.status("live")

            def drain(peer):
                out = []
                while not peer.queue.empty():
                    out.append(peer.queue.get_nowait())
                return out

            def slots(events):
                return [
                    x for e in events if e["type"] == "snapshot" for x in e["items"]
                    if "sessionQuotes" in x
                ]

            try:
                drain(watcher)
                drain(other)
                with patch("backend.realtime.clock", side_effect=lambda: now[0]), patch(
                    "backend.realtime.SESSION_PUSH_SECONDS", 0.012
                ):
                    first = instant("2025-12-01T14:29:55Z")
                    for i in range(28):
                        stamp = iso(first + dt.timedelta(microseconds=1000 * i))
                        h.trade(dict(S="MU", x="V", i=10 + i, p=80 + i, t=stamp))
                    self.assertEqual(list(h.session_pushes), ["MU"])
                    await asyncio.sleep(0.04)
                    emitted = slots(drain(watcher))
                    self.assertEqual(len(emitted), 1)
                    self.assertEqual(emitted[0]["sessionQuotes"]["pre"]["price"], 107)
                    self.assertEqual(emitted[0]["sessionQuoteStatus"]["regular"], "session_not_started")
                    self.assertEqual(slots(drain(other)), [])
                    await asyncio.sleep(0.03)
                    self.assertEqual(slots(drain(watcher)), [])
                    self.assertFalse(h.session_pushes)
                    self.assertEqual(len(p.limits["alpaca"]), 0)

                    now[0] = instant("2025-12-01T14:31:00Z")
                    h.trade(dict(S="MU", x="V", i=44, p=116, t="2025-12-01T14:30:52Z"))
                    await asyncio.sleep(0.04)
                    active = slots(drain(watcher))
                    self.assertEqual(len(active), 1)
                    self.assertEqual(active[0]["sessionQuotes"]["pre"]["price"], 107)
                    self.assertEqual(active[0]["sessionQuotes"]["regular"]["price"], 116)
                    self.assertEqual(active[0]["sessionQuotesAt"], iso(now[0]))
                    self.assertEqual(active[0]["sessionQuoteStatus"]["post"], "session_not_started")

                    # Cancel the most recent premarket ID while a regular trade remains.
                    now[0] += dt.timedelta(microseconds=1)
                    h.trade_notice(dict(T="x", S="MU", x="V", i=37, a="C", t=iso(now[0])))
                    after = slots(drain(watcher))[-1]
                    self.assertEqual(after["sessionQuoteStatus"]["pre"], "trade_reverification_pending")
                    self.assertIsNone(after["sessionQuotes"]["pre"])
                    self.assertEqual(after["sessionQuotes"]["regular"]["price"], 116)
                    self.assertEqual(h.get("MU")["price"], 116)
                    await asyncio.sleep(0.03)
                    self.assertFalse(slots(drain(watcher)))
                    self.assertEqual(len(p.limits["alpaca"]), 0)
            finally:
                await h.close()
                await hist.close()
                await p.close()
                store.close()
