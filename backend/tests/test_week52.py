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
from backend.providers import Providers, Upstream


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
        self.problem = None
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
        if self.problem:
            raise self.problem("fixture-only network outcome", request=req)
        if self.invalid:
            return httpx.Response(200, content=b"broken json")
        if self.status == 302:
            return httpx.Response(302, headers={"Location": "https://never-follow.invalid"})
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

    def test_redirect_and_not_found_do_not_follow_or_return_stale(self):
        for code, error in ((302, "provider_redirect_rejected"), (404, "metric_not_available")):
            self.status = 200
            self.assertEqual(self.get().json()["status"], "fresh")
            self.expire("MU")
            before = len(self.calls)
            self.status = code
            result = self.get()
            self.assertEqual(result.json(), {"error": error})
            self.assertEqual(len(self.calls), before + 1)
            self.assertNotIn(("week52", "MU"), self.p.cache)

    def test_only_timeout_is_a_stale_opportunity_not_other_transport_failures(self):
        self.assertEqual(self.get().json()["status"], "fresh")
        self.expire("MU")
        self.problem = httpx.ReadTimeout
        self.assertEqual(self.get().json()["status"], "stale")
        self.problem = httpx.ConnectError
        self.assertEqual(self.get().json(), {"error": "metric_request_rejected"})
        self.assertNotIn(("week52", "MU"), self.p.cache)


class Week52AuthorizationRace(unittest.IsolatedAsyncioTestCase):
    async def run_race(self, late_status, denial, other_warm):
        import asyncio

        with tempfile.TemporaryDirectory() as temp:
            cfg = Settings(Path(temp) / "watch.sqlite", finnhub="fixture-only")
            entered, release = asyncio.Event(), asyncio.Event()
            stage = [None]
            calls = []

            def reference(symbol):
                return httpx.Response(200, json={"symbol": symbol, "metric": FIELDS})

            async def source(req):
                ticker = req.url.params.get("symbol") or "profile-fixture"
                calls.append((req.url.path, ticker))
                if req.url.path.endswith("profile2"):
                    if stage[0] == "profile-denied":
                        return httpx.Response(401)
                    return httpx.Response(200, json={"ticker": ticker})
                if stage[0] is None:
                    return reference(ticker)
                if req.url.path == "/api/v1/stock/metric" and ticker == "TSLA":
                    if not entered.is_set():
                        entered.set()
                        await release.wait()
                        return reference(ticker) if late_status == 200 else httpx.Response(late_status)
                    return httpx.Response(denial)
                return reference(ticker)

            p = Providers(cfg, transport=httpx.MockTransport(source))
            async with p.client:
                with patch("backend.providers.clock", return_value=MOCK_QUERY_AT):
                    await p.week52("MU")
                    await p.week52("TSLA")
                    await p.profile("MU")
                    _, old = p.cache[("week52", "TSLA")]
                    p.cache[("week52", "TSLA")] = (time.monotonic() - 2, old)
                    stage[0] = "race"
                    task = asyncio.create_task(p.week52("TSLA"))
                    try:
                        await asyncio.wait_for(entered.wait(), timeout=1)
                        with self.assertRaises(Upstream) as err:
                            await p.week52("TSLA")
                        self.assertEqual(err.exception.kind, "provider_auth" if denial == 401 else "feed_not_entitled")
                    finally:
                        release.set()
                    with self.assertRaises(Upstream) as err:
                        await task
                    self.assertEqual(err.exception.kind, "provider_auth" if denial == 401 else "feed_not_entitled")
                    self.assertNotIn(("week52", "TSLA"), p.cache)
                    self.assertNotIn(("week52", "MU"), p.cache)
                    self.assertEqual(("profile", "MU") in p.cache, other_warm)
                    stage[0] = None
                    n = len(calls)
                    self.assertEqual((await p.week52("MU"))["status"], "fresh")
                    self.assertEqual(len(calls), n + 1)
                    stage[0] = "profile-denied"
                    with self.assertRaises(Upstream) as err:
                        await p.profile("NVDA")
                    self.assertEqual(err.exception.kind, "provider_auth")
                    self.assertNotIn(("week52", "MU"), p.cache)

    async def test_late_200_after_token_denial_and_unrelated_previously_warm_stock(self):
        await self.run_race(200, 401, False)

    async def test_late_503_after_endpoint_denial_keeps_separate_profile_scope_only(self):
        await self.run_race(503, 403, True)


class SharedRateDeadline(unittest.IsolatedAsyncioTestCase):
    async def test_cross_symbol_429_from_older_request_never_shortens_finnhub_budget(self):
        import asyncio
        from types import SimpleNamespace

        with tempfile.TemporaryDirectory() as temp:
            cfg = Settings(Path(temp) / "watch.sqlite", key="fixture", secret="fixture", finnhub="fixture-only")
            first_entered, release_old = asyncio.Event(), asyncio.Event()
            time_at = [1000.0]
            reached = []

            async def provider(req):
                reached.append((req.url.host, req.url.params.get("symbol"), time_at[0]))
                if req.url.host == "paper-api.alpaca.markets":
                    return httpx.Response(200, json=[])
                if req.url.params.get("symbol") == "MU":
                    first_entered.set()
                    await release_old.wait()
                return httpx.Response(429)

            async def request(call):
                with self.assertRaises(Upstream) as e:
                    await call
                self.assertEqual(e.exception.kind, "provider_rate_limit")

            p = Providers(cfg, transport=httpx.MockTransport(provider))
            async with p.client:
                with patch("backend.providers.time", SimpleNamespace(monotonic=lambda: time_at[0])):
                    delayed = asyncio.create_task(request(p.week52("MU")))
                    try:
                        await asyncio.wait_for(first_entered.wait(), 1)
                        time_at[0] = 1010
                        # Profile and news share the exact same Finnhub budget.
                        await request(p.profile("TSLA"))
                        self.assertEqual(p.deadline["finnhub"], 1070)
                    finally:
                        time_at[0] = 1011
                        release_old.set()
                    await delayed
                    self.assertEqual(p.deadline["finnhub"], 1071)
                    time_at[0] = 1065
                    await request(p.week52("GOOG"))
                    await request(p.news("AAPL"))
                    self.assertEqual(len(reached), 2)
                    self.assertEqual(await p.get("assets", {}), [])
                    self.assertNotIn("alpaca", p.deadline)
