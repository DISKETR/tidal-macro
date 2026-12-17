"""No Internet; the real private FastAPI route, provider guards and local cache."""

from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.market import instant
from backend.providers import Providers


ORIGIN = "http://127.0.0.1:8765"
MOCK_QUERY_AT = instant("2026-12-17T17:20:00Z")
FIELDS = {
    "52WeekHigh": 149.21,
    "52WeekHighDate": "2026-11-28",
    "52WeekLow": 84.99001,
    "52WeekLowDate": "2026-02-25",
    "marketCapitalization": 111111,
    "currency": "EUR",
}


class Week52(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.cfg = Settings(Path(self.temp.name) / "current.sqlite", finnhub="fixture-only")
        self.status = 200
        self.response_fields = FIELDS.copy()
        self.response_symbol = None
        self.calls = []
        self.invalid = False
        self.p = Providers(self.cfg, transport=httpx.MockTransport(self.source))
        self.client = TestClient(
            create_app(self.cfg, self.p), base_url=ORIGIN, client=("127.0.0.1", 4020)
        )
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        clock = patch("backend.providers.clock", return_value=MOCK_QUERY_AT)
        clock.start()
        self.addCleanup(clock.stop)

    def source(self, req):
        assert req.method == "GET"
        assert req.headers["X-Finnhub-Token"] == "fixture-only"
        assert "APCA-API-KEY-ID" not in req.headers and req.url.host == "finnhub.io"
        assert req.url.path == "/api/v1/stock/metric"
        assert set(req.url.params) == {"symbol", "metric"}
        assert req.url.params["metric"] == "all"
        symbol = req.url.params["symbol"]
        self.calls.append(symbol)
        if self.invalid:
            return httpx.Response(200, content=b"broken json")
        return httpx.Response(
            self.status,
            json={
                "symbol": self.response_symbol or symbol,
                "metric": self.response_fields,
                "series": {"unrelated": "private"},
                "asOf": "2026-06-01",
            },
        )

    def get(self, symbol="MU", **kw):
        return self.client.get(f"/api/v1/stocks/{symbol}/52-week", **kw)

    def expire(self, symbol, seconds=1):
        key = ("week52", symbol)
        _, row = self.p.cache[key]
        self.p.cache[key] = (time.monotonic() - seconds, row)

    def test_allowlist_timestamp_scope_cache_and_same_origin(self):
        self.assertEqual(self.get(headers={"Origin": "https://elsewhere.example"}).status_code, 403)
        self.assertEqual(self.get("mu").status_code, 400)
        self.assertEqual(self.calls, [])
        r = self.get("MU", params={"metric": "unsafe", "url": "https://elsewhere.example"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["cache-control"], "private, no-store")
        self.assertEqual(r.json(), {
            "symbol": "MU", "source": "finnhub", "status": "fresh",
            "denomination": "source_unit_unverified", "high": 149.21, "highDate": "2026-11-28",
            "low": 84.99001, "lowDate": "2026-02-25", "queriedAt": "2026-12-17T17:20:00.000000Z",
        })
        self.assertEqual(self.get().json()["status"], "cached")
        self.assertEqual(self.calls, ["MU"])
        self.response_fields["52WeekHigh"] = 210
        self.assertEqual(self.get("TSLA").json()["high"], 210)
        self.assertEqual(self.get("MU").json()["high"], 149.21)

    def test_wrong_incomplete_and_nonnumeric_do_not_emit_partial_values(self):
        for fields in (
            {"52WeekLowDate": None}, {"52WeekHighDate": "2026-02-31"},
            {"52WeekLowDate": "2025-01-17"}, {"52WeekLowDate": "2026-12-18"},
            {"52WeekHigh": "149.21"}, {"52WeekHigh": True}, {"52WeekHigh": 0},
            {"52WeekHigh": 30}, {"52WeekHigh": 10**500},
        ):
            self.response_fields = {**FIELDS, **fields}
            self.assertEqual(self.get().json()["status"], "unavailable")
            self.assertNotIn("high", self.get().json())
            self.assertNotIn(("week52", "MU"), self.p.cache)
        self.response_fields = FIELDS.copy()
        self.response_symbol = "NVDA"
        self.assertEqual(self.get().json()["reason"], "metric_symbol_unverified")

    def test_throttle_can_only_keep_unexpired_own_verified_previous_result(self):
        start = self.get().json()
        self.expire("MU")
        self.status = 429
        stale = self.get().json()
        self.assertEqual((stale["status"], stale["reason"]), ("stale", "provider_rate_limit"))
        self.assertEqual((stale["high"], stale["queriedAt"]), (start["high"], start["queriedAt"]))
        self.assertEqual(self.get("TSLA").status_code, 429)
        self.assertEqual(self.calls, ["MU", "MU"])
        self.expire("MU", 6 * 3600)
        self.assertEqual(self.get().status_code, 429)
        self.assertNotIn(("week52", "MU"), self.p.cache)

    def test_authorization_and_malformed_refresh_do_not_retain_cache(self):
        self.get()
        self.expire("MU")
        self.status = 403
        r = self.get()
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json(), {"error": "feed_not_entitled"})
        self.assertNotIn(("week52", "MU"), self.p.cache)
        self.status = 200
        self.get()
        self.expire("MU")
        self.invalid = True
        self.assertEqual(self.get().json(), {"error": "metric_incomplete"})
        self.assertNotIn(("week52", "MU"), self.p.cache)
