"""ASGI lifecycle regression with local fakes only."""

import asyncio
import json
from pathlib import Path
import tempfile
import unittest

import anyio

from backend.config import Settings
from backend.main import create_app
from backend.tests.test_private_backend import FakeProvider


class Socket:
    def __init__(self, accepting=False, failure=False):
        self.accepting = accepting
        self.failure = failure
        self.started = asyncio.Event()
        self.active = asyncio.Event()
        self.done = asyncio.Event()
        self.parent_joined = False
        self.packets = 0

    async def accept(self):
        self.started.set()
        if self.failure:
            raise OSError("synthetic disconnected accept")
        if self.accepting:
            await self.done.wait()

    async def receive(self):
        self.packets += 1
        if self.packets == 1:
            return {
                "type": "websocket.receive",
                "text": json.dumps(
                    {"type": "subscribe", "requestId": "p", "symbols": ["MU"]}
                ),
            }
        self.active.set()
        try:
            await self.done.wait()
            return {"type": "websocket.disconnect", "code": 1000}
        finally:
            self.parent_joined = True

    async def send_json(self, _):
        pass


class SocketLifecycle(unittest.IsolatedAsyncioTestCase):
    async def test_accept_cancel_failure_and_live_connection_do_not_leak(self):
        with tempfile.TemporaryDirectory() as d:
            app = create_app(Settings(Path(d) / "q.db"), provider=FakeProvider())
            async with app.router.lifespan_context(app):
                h = app.state.hub
                endpoint = next(
                    r.endpoint for r in app.routes if r.path == "/ws/v1/quotes"
                )
                broken = Socket(failure=True)
                with self.assertRaises(OSError):
                    await endpoint(broken)
                self.assertEqual(h.peers, [])
                blocked = Socket(accepting=True)
                async with anyio.create_task_group() as tg:
                    tg.start_soon(endpoint, blocked)
                    await asyncio.wait_for(blocked.started.wait(), 0.5)
                    self.assertEqual(len(h.peers), 1)
                    tg.cancel_scope.cancel()
                self.assertEqual(h.peers, [])
                self.assertEqual(h.desired(), [])
                for cancel in (False, True):
                    peer = Socket()
                    async with anyio.create_task_group() as tg:
                        tg.start_soon(endpoint, peer)
                        await asyncio.wait_for(peer.active.wait(), 0.5)
                        self.assertEqual((len(h.peers), h.desired()), (1, ["MU"]))
                        if cancel:
                            tg.cancel_scope.cancel()
                        else:
                            peer.done.set()
                    self.assertEqual((h.peers, h.desired()), ([], []))
                    self.assertTrue(peer.parent_joined)
