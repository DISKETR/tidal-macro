"""Synthetic checks for no-redirect policy and positive evidence only."""

import datetime as dt
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.config import Settings
from backend.market import clock, iso
from backend.providers import FixedDestinationConnect, Providers
from backend.tests.smoke_local import fresh_regular_trade, snapshot_count


class Evidence(unittest.IsolatedAsyncioTestCase):
    def test_no_redirection(self):
        # Policy hook is unconditional: the original failure is never a new URL.
        failure = ValueError("synthetic")
        self.assertIs(FixedDestinationConnect.process_redirect(None, failure), failure)

    async def test_fixed_stream_route(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(Path(tmp) / "db", key="fixture", secret="fixture")
            p = Providers(cfg)
            try:
                with patch("backend.providers.FixedDestinationConnect") as connect:
                    p.open_stream()
                    args, kwargs = connect.call_args
                    self.assertEqual(args, ("wss://stream.data.alpaca.markets/v2/iex",))
                    self.assertIsNone(kwargs["proxy"])
            finally:
                await p.close()

    def test_smoke_requires_distinct_symbols_and_a_recent_regular_trade(self):
        q = dict(
            symbol="MU",
            source="alpaca",
            feed="iex",
            isMock=False,
            price=10,
            eventTime=iso(clock() - dt.timedelta(seconds=2)),
            session="regular",
            isStale=False,
        )
        self.assertTrue(fresh_regular_trade(q))
        for t in (
            clock() - dt.timedelta(seconds=121),
            clock() + dt.timedelta(seconds=3),
        ):
            self.assertFalse(fresh_regular_trade(dict(q, eventTime=iso(t))))
        self.assertFalse(fresh_regular_trade(dict(q, session="post")))
        self.assertEqual(snapshot_count({"items": [q, q]}), 1)
        self.assertEqual(snapshot_count({"items": [q, dict(q, symbol="TSLA")]}), 2)
