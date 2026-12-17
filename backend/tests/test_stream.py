"""Synthetic duplex transport: subscription confirmation and multi-client isolation."""

import asyncio
import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from backend.market import iso, clock
from backend.realtime import Hub
from backend.providers import Upstream
from backend.storage import Store


class Loop:
    def __init__(self):
        self.packets = asyncio.Queue()
        self.sent = []
        self.symbols = set()
        self.opens = 0
        self.closes = 0

    async def __aenter__(self):
        self.opens += 1
        return self

    async def __aexit__(self, *args):
        self.closes += 1

    async def send(self, text):
        msg = json.loads(text)
        self.sent.append(msg)
        if msg["action"] == "subscribe":
            self.symbols.update(msg["trades"])
        if msg["action"] == "unsubscribe":
            self.symbols.difference_update(msg["trades"])
        await self.packets.put(
            json.dumps(
                [
                    {
                        "T": "subscription",
                        "trades": sorted(self.symbols),
                        "bars": sorted(self.symbols),
                    }
                ]
            )
        )

    async def recv(self):
        return await self.packets.get()


class Service:
    def __init__(self):
        self.ws = Loop()
        self.auth = 0
        self.cal = {}

    def open_stream(self):
        return self.ws

    async def authenticate(self, ws):
        self.auth += 1


async def until(p, kind, matcher=lambda x: True):
    async with asyncio.timeout(3):
        while True:
            got = await p.queue.get()
            if got["type"] == kind and matcher(got):
                return got


class Stream(unittest.IsolatedAsyncioTestCase):
    async def test_confirmed_union_then_releases_only_unwanted(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Service()
            db = Store(Path(tmp) / "db")
            h = Hub(p, db, 2)
            a = h.add()
            b = h.add()
            try:
                h.select(a, "subscribe", ["MU"], "a")
                h.select(b, "subscribe", ["MU", "AB", "XYZ"], "b")
                ack = await until(b, "ack", lambda m: m["active"] == ["MU", "AB"])
                self.assertEqual(ack["snapshotOnly"], ["XYZ"])
                self.assertEqual(p.ws.opens, 1)
                await p.ws.packets.put(
                    json.dumps([{"T": "t", "S": "AB", "p": 10, "t": iso(clock())}])
                )
                trade = await until(b, "trade")
                self.assertEqual(trade["symbol"], "AB")
                self.assertIsNone(trade["changePercent"])
                self.assertFalse(any(m["type"] == "trade" for m in a.queue._queue))
                h.remove(a)
                h.select(b, "unsubscribe", ["MU", "XYZ"], "u")
                await until(
                    b,
                    "ack",
                    lambda m: m["active"] == ["AB"]
                    and any(x["action"] == "unsubscribe" for x in p.ws.sent),
                )
                self.assertEqual(p.ws.symbols, {"AB"})
                self.assertEqual(p.ws.opens, 1)
                self.assertEqual(p.auth, 1)
                h.remove(b)
                await asyncio.wait_for(h.task, 3)
                self.assertEqual(p.ws.closes, 1)
            finally:
                await h.close()
                db.close()

    async def test_overflow_requires_reset(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Service()
            db = Store(Path(tmp) / "db")
            h = Hub(p, db, 2)
            a = h.add()
            for i in range(80):
                a.emit({"type": "trade", "n": i})
            self.assertTrue(a.overflow)
            self.assertEqual(a.queue.qsize(), 1)
            self.assertEqual(a.queue.get_nowait()["type"], "reset")
            await h.close()
            db.close()

    async def test_no_viewer_releases_wait_and_reselection_preserves_406_cooldown(self):
        class Busy(Service):
            def __init__(self):
                super().__init__()
                self.calls = 0

            def open_stream(self):
                self.calls += 1
                raise Upstream("connection_limit")

        with tempfile.TemporaryDirectory() as tmp:
            p = Busy()
            db = Store(Path(tmp) / "db")
            h = Hub(p, db, 2)
            a = h.add()
            try:
                h.select(a, "subscribe", ["MU"], "a")
                await until(a, "status", lambda m: m["stream"] == "offline")
                self.assertEqual(p.calls, 1)
                h.remove(a)
                await asyncio.wait_for(h.task, 0.5)
                b = h.add()
                h.select(b, "subscribe", ["TSLA"], "b")
                await asyncio.sleep(0.03)
                self.assertEqual(p.calls, 1)
                h.remove(b)
                await asyncio.wait_for(h.task, 0.5)
            finally:
                await h.close()
                db.close()

    async def test_concurrent_selection_during_awaited_send_does_not_require_a_packet(
        self,
    ):
        class Paused(Loop):
            def __init__(self):
                super().__init__()
                self.first = asyncio.Event()
                self.release = asyncio.Event()
                self.next = asyncio.Event()

            async def send(self, text):
                self.sent.append(json.loads(text))
                if len(self.sent) == 1:
                    self.first.set()
                    await self.release.wait()
                else:
                    self.next.set()

        with tempfile.TemporaryDirectory() as tmp:
            p = Service()
            p.ws = Paused()
            db = Store(Path(tmp) / "db")
            h = Hub(p, db, 2)
            a = h.add()
            b = h.add()
            try:
                h.select(a, "subscribe", ["MU"], "a")
                await asyncio.wait_for(p.ws.first.wait(), 0.5)
                h.select(b, "subscribe", ["TSLA"], "b")
                p.ws.release.set()
                await asyncio.wait_for(p.ws.next.wait(), 0.5)
                self.assertEqual(p.ws.sent[1]["trades"], ["TSLA"])
            finally:
                await h.close()
                db.close()

    async def test_future_bar_never_precedes_valid_same_symbol_bar(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Service()
            db = Store(Path(tmp) / "db")
            h = Hub(p, db, 2)
            a = h.add()
            try:
                h.select(a, "subscribe", ["MU"], "q")
                await until(a, "ack", lambda m: m["active"] == ["MU"])
                now = clock()

                def candle(t, c):
                    return dict(T="b", S="MU", t=iso(t), o=c, h=c, l=c, c=c, v=1)

                await p.ws.packets.put(
                    json.dumps(
                        [
                            candle(now + dt.timedelta(minutes=30), 96),
                            candle(now - dt.timedelta(minutes=1), 10),
                        ]
                    )
                )
                first = await until(a, "bar")
                self.assertEqual(first["bar"]["close"], 10)
            finally:
                await h.close()
                db.close()
