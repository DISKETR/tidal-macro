"""Offline-only regression suite. All transport values are deterministic fixtures."""

from pathlib import Path
import datetime as dt
import tempfile
import unittest
from unittest.mock import patch
import httpx
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from backend.config import Settings
from backend.main import create_app
from backend.market import (
    clock,
    instant,
    quote,
    session,
    sessions,
    observation_fault,
    iso,
)
from backend.providers import Providers, Upstream
from backend.realtime import Hub
from backend.storage import Store

SERVER = "http://127.0.0.1:8765"
HEAD = {"Origin": SERVER}
DAYS = sessions(
    [
        {"date": "2025-11-26", "open": "09:30", "close": "16:00"},
        {"date": "2025-11-28", "open": "09:30", "close": "13:00"},
    ]
)


def sample(s="MU", price=20):
    return quote(
        s,
        {"t": "2025-11-28T15:00:00Z", "p": price},
        {"t": "2025-11-26T05:00:00Z", "c": 10},
        {"t": "2025-11-28T05:00:00Z", "o": 12, "v": 100},
        DAYS,
        instant("2025-11-28T15:00:05Z"),
    )


class FakeProvider:
    def __init__(self):
        self.cal = DAYS
        self.fetches = 0

    async def snapshots(self, xs):
        self.fetches += 1
        return {s: sample(s) for s in xs if s != "MISS"}

    async def assets(self):
        return [("MU", "Fixture Corp", "TEST"), ("AB", "Fixture AB", "TEST")]

    async def close(self):
        pass

    def open_stream(self):
        raise Upstream("provider_not_configured")

    async def history(self, s, r):
        return {"bars": []}

    async def news(self, s):
        return {"items": []}

    async def profile(self, s):
        return {"profile": None}


class Api(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.p = FakeProvider()
        self.cfg = Settings(self.root / "data.db")
        self.client = TestClient(
            create_app(self.cfg, self.p), base_url=SERVER, client=("127.0.0.1", 1234)
        )
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.tmp.cleanup()

    def test_order_and_conflicts(self):
        c = self.client
        self.assertEqual(
            c.get("/api/v1/watchlist").json(), {"symbols": [], "version": 0}
        )

        def put(v, xs):
            return c.put(
                "/api/v1/watchlist", json={"version": v, "symbols": xs}, headers=HEAD
            )

        self.assertEqual(
            put(0, ["MU", "AB"]).json(), {"version": 1, "symbols": ["MU", "AB"]}
        )
        self.assertEqual(put(0, ["AB"]).status_code, 409)
        self.assertEqual(put(1, ["AB", "MU"]).json()["version"], 2)
        self.assertEqual(put(2, ["MU", "MU"]).status_code, 400)
        self.assertEqual(put(2, ["unknown symbol"]).status_code, 400)
        other = Store(self.cfg.database)
        try:
            self.assertEqual(other.watchlist(), {"version": 2, "symbols": ["AB", "MU"]})
        finally:
            other.close()

    def test_access(self):
        c = self.client
        self.assertEqual(
            c.put("/api/v1/watchlist", json={"version": 0, "symbols": []}).status_code,
            403,
        )
        for headers in (
            {"Origin": "https://other.invalid"},
            {"Host": "other.invalid"},
            {"Sec-Fetch-Site": "cross-site"},
        ):
            self.assertEqual(
                c.get("/api/v1/watchlist", headers=headers).status_code, 403
            )
        self.assertEqual(c.get("/api/v1/health").json()["db"], "ok")
        self.assertIn("no-store", c.get("/api/v1/watchlist").headers["cache-control"])

    def test_remote_identity(self):
        cfg = Settings(
            self.root / "other.db",
            origin="https://private.test.ts.net",
            owner="owner@example.test",
        )
        with TestClient(
            create_app(cfg, FakeProvider()),
            base_url=cfg.origin,
            client=("127.0.0.1", 3333),
        ) as c:
            self.assertEqual(c.get("/api/v1/watchlist").status_code, 403)
            self.assertEqual(
                c.get(
                    "/api/v1/watchlist", headers={"Tailscale-User-Login": cfg.owner}
                ).status_code,
                200,
            )
        with TestClient(
            create_app(cfg, FakeProvider()),
            base_url=cfg.origin,
            client=("192.0.2.1", 3333),
        ) as c:
            self.assertEqual(
                c.get(
                    "/api/v1/watchlist", headers={"Tailscale-User-Login": cfg.owner}
                ).status_code,
                403,
            )

    def test_search_and_partial(self):
        c = self.client
        self.assertEqual(
            c.get("/api/v1/search?q=Fixture").json()["items"][0]["symbol"], "AB"
        )
        rows = c.get("/api/v1/quotes?symbols=MU,MISS").json()["items"]
        self.assertEqual(rows[0]["changePercent"], 100)
        self.assertEqual(rows[1]["error"], "no_data")
        self.assertEqual(
            c.get("/api/v1/quotes?symbols=MU").json()["items"][0]["symbol"], "MU"
        )
        self.assertEqual(self.p.fetches, 1)
        self.assertEqual(c.get("/api/v1/stocks/MU/bars?range=BROKEN").status_code, 400)

    def test_no_provider(self):
        with TestClient(
            create_app(Settings(self.root / "empty.db")),
            base_url=SERVER,
            client=("127.0.0.1", 4456),
        ) as c:
            self.assertEqual(c.get("/api/v1/health").json()["stream"], "idle")
            self.assertEqual(
                c.get("/api/v1/quotes?symbols=MU").json()["items"],
                [{"symbol": "MU", "error": "provider_not_configured"}],
            )

    def test_private_static(self):
        pub = self.root / "public"
        pub.mkdir()
        (pub / "index.html").write_text("<html><head></head></html>")
        (pub / "store").mkdir()
        (pub / "store" / "news.json").write_text("[]")
        with TestClient(
            create_app(Settings(self.root / "statics.db", public=pub), FakeProvider()),
            base_url=SERVER,
            client=("127.0.0.1", 1201),
        ) as c:
            self.assertIn('name="tidal-watchlist-mode"', c.get("/tidal-macro/").text)
            self.assertEqual(c.get("/tidal-macro/store/news.json").json(), [])
            self.assertEqual(c.get("/tidal-macro/store/private.db").status_code, 404)
            self.assertEqual(c.get("/tidal-macro/config").status_code, 404)

    def test_socket(self):
        c = self.client
        with self.assertRaises(WebSocketDisconnect):
            with c.websocket_connect("ws://127.0.0.1:8765/ws/v1/quotes"):
                pass
        with c.websocket_connect(
            "ws://127.0.0.1:8765/ws/v1/quotes", headers=HEAD
        ) as ws:
            self.assertEqual(ws.receive_json()["type"], "status")
            ws.send_json({"type": "subscribe", "requestId": "q", "symbols": ["MU"]})
            a = ws.receive_json()
            b = ws.receive_json()
            self.assertEqual((a["type"], b["type"]), ("snapshot", "ack"))
            self.assertEqual(b["active"], [])
            self.assertEqual(b["pending"], ["MU"])
            self.assertEqual(a["epoch"], b["epoch"])
            self.assertLess(a["seq"], b["seq"])


class Market(unittest.TestCase):
    def test_clock_precision_and_civil_overflow(self):
        now = instant("2025-11-28T15:00:00Z")
        self.assertIsNone(observation_fault(now, now))
        self.assertEqual(
            observation_fault(now + dt.timedelta(microseconds=1), now),
            "clock_skew_pending",
        )
        self.assertIsNone(instant("0001-01-01T00:00:00+12:00"))
        self.assertEqual(observation_fault(None, now), "invalid_event_time")

    def test_calendar_and_basis(self):
        self.assertEqual(session(instant("2025-11-28T18:01:00Z"), DAYS), "post")
        self.assertEqual(session(instant("2025-11-27T16:00:00Z"), DAYS), "unknown")
        self.assertEqual(sample()["baselineDate"], "2025-11-26")
        self.assertIsNone(
            quote(
                "MU",
                {"t": "2025-11-28T15:00:00Z", "p": 12},
                {"t": "2025-11-28T05:00:00Z", "c": 10},
                {},
                DAYS,
                clock(),
            )["change"]
        )


class Transport(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.cfg = Settings(
            Path(self.t.name) / "db", key="fixture", secret="fixture", finnhub="fixture"
        )

    async def asyncTearDown(self):
        self.t.cleanup()

    async def test_pagination_filter_sort_and_headers(self):
        hits = []

        def call(req):
            hits.append((req.url.host, req.url.path, req.url.params.get("page_token")))
            assert (
                req.headers.get("APCA-API-KEY-ID") == "fixture"
                and "x-finnhub-token" not in req.headers
            )
            if req.url.path.endswith("calendar"):
                return httpx.Response(
                    200,
                    json=[{"date": "2025-11-28", "open": "09:30", "close": "13:00"}],
                )

            def b(t, v):
                return dict(t=t, o=10, h=15, l=8, c=12, v=v)

            if req.url.params.get("page_token") == "next":
                return httpx.Response(
                    200,
                    json={
                        "bars": {
                            "MU": [
                                b("2025-11-28T15:01:00Z", 3),
                                b("2025-11-28T15:00:00Z", 2),
                            ]
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "bars": {
                        "MU": [
                            b("2025-11-28T15:00:00Z", 1),
                            b("2025-11-28T19:00:00Z", 4),
                        ]
                    },
                    "next_page_token": "next",
                },
            )

        p = Providers(self.cfg, httpx.MockTransport(call))
        with patch(
            "backend.providers.clock", return_value=instant("2025-11-28T20:00:00Z")
        ):
            got = await p.history("MU", "1D")
        self.assertEqual([b["volume"] for b in got["bars"]], [2, 3])
        self.assertEqual(hits[0][0], "paper-api.alpaca.markets")
        self.assertEqual(hits[-1][2], "next")
        await p.close()

    async def test_entitlement_rate_and_no_redirect(self):
        for status, kind in [
            (403, "feed_not_entitled"),
            (429, "provider_rate_limit"),
            (302, "provider_unavailable"),
        ]:
            calls = []

            def call(req):
                calls.append(req.url.host)
                self.assertNotIn("APCA-API-KEY-ID", req.headers)
                return httpx.Response(
                    status, headers={"location": "https://example.invalid/"}, json={}
                )

            p = Providers(self.cfg, httpx.MockTransport(call))
            with self.assertRaises(Upstream) as e:
                await p.profile("MU")
            self.assertEqual(e.exception.kind, kind)
            self.assertEqual(calls, ["finnhub.io"])
            await p.close()

    async def test_poisoned_durable_quote_is_ignored_in_rest_and_replaced(self):
        p = FakeProvider()
        db = Store(self.cfg.database)
        hub = Hub(p, db, 30)
        t = instant("2025-11-28T15:00:00Z")
        poisoned = dict(
            sample(), eventTime=iso(t + dt.timedelta(minutes=25)), price=999
        )
        db.write_quotes([poisoned])
        try:
            with patch("backend.realtime.clock", return_value=t):
                self.assertIsNone(hub.get("MU"))
                row = (await hub.snapshots(["MU"]))[0]
                self.assertEqual(row["price"], 20)
                self.assertFalse(row["isStale"])
                self.assertNotIn("error", row)
                hub.flush()
            self.assertEqual(db.quote("MU")["price"], 20)
        finally:
            await hub.close()
            db.close()

    async def test_rest_exposes_explicit_clock_rejection_without_store_mutation(self):
        now = instant("2025-11-28T15:00:00Z")
        p = FakeProvider()
        db = Store(self.cfg.database)
        h = Hub(p, db, 30)
        near = dict(sample(), eventTime=iso(now + dt.timedelta(seconds=2)), price=808)
        wrong = dict(
            sample("AB"),
            eventTime=iso(now + dt.timedelta(seconds=2, microseconds=1)),
            price=888,
        )

        async def feed(_):
            return {"MU": near, "AB": wrong}

        p.snapshots = feed
        try:
            with patch("backend.realtime.clock", return_value=now):
                h.save(sample("AB", 12))
                a, b = await h.snapshots(["MU", "AB"])
                self.assertEqual(a, {"symbol": "MU", "error": "clock_skew_pending"})
                self.assertEqual(
                    (b["price"], b["isStale"], b["isCached"], b["error"]),
                    (12, True, True, "invalid_event_time"),
                )
                self.assertIsNone(h.get("MU"))
                self.assertEqual(h.get("AB")["price"], 12)
        finally:
            await h.close()
            db.close()

    async def test_mixed_snapshot_retry_keeps_reason_per_symbol(self):
        p = FakeProvider()
        db = Store(self.cfg.database)
        hub = Hub(p, db, 30)
        try:
            hub.save(sample("MISS"))
            first = await hub.snapshots(["MISS", "MU"])
            again = await hub.snapshots(["MU", "MISS"])
            self.assertEqual(p.fetches, 1)
            self.assertEqual(first[0]["error"], "no_data")
            self.assertEqual(again[1]["error"], "no_data")
            self.assertTrue(first[0]["isCached"])
            self.assertTrue(first[0]["isStale"])
            self.assertFalse(first[1]["isCached"])
            self.assertNotIn("error", again[0])
        finally:
            await hub.close()
            db.close()

    async def test_stale_and_older_snapshot(self):
        db = Store(self.cfg.database)
        p = FakeProvider()
        h = Hub(p, db, 1)
        rows = await h.snapshots(["MU"])
        self.assertEqual(rows[0]["price"], 20)
        q = sample(price=999)
        q["eventTime"] = "2025-11-25T15:00:00.000000Z"
        self.assertEqual(h.save(q)["price"], 20)
        a = h.add()
        b = h.add()
        h.select(a, "subscribe", ["MU"], "a")
        h.select(b, "subscribe", ["MU", "AB"], "b")
        self.assertEqual(h.desired(), ["MU"])
        self.assertEqual(b.queue.get_nowait()["type"], "status")
        self.assertEqual(b.queue.get_nowait()["snapshotOnly"], ["AB"])
        h.remove(a)
        self.assertEqual(h.desired(), ["MU"])
        h.remove(b)
        await h.close()
        self.assertEqual(db.quote("MU")["price"], 20)
        db.close()


if __name__ == "__main__":
    unittest.main()
