"""Local accelerated replay. No real account, network providers or saved watchlist."""
import argparse
import asyncio
import datetime as dt
import json
import random
import shutil
import socket
import tempfile
import time
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import patch

import httpx
import uvicorn

from backend.config import Settings
from backend.main import create_app
from backend.market import instant, iso
from backend.providers import Providers, Upstream

ROOT = Path(__file__).resolve().parents[1]
OPEN = instant("2026-12-18T14:30:00Z")
DAY = "2026-12-18"
SYMBOLS = {"NVDA": 137, "AAPL": 220, "TSLA": 265}
PER_MINUTE = 6
TOTAL = 390 * PER_MINUTE
PERIOD = 0.85  # six synthetic prints per simulated minute


def series(symbol, start):
    rng = random.Random(symbol)
    prices, sizes = [], []
    price = start
    for _ in range(TOTAL):
        price = round(price + rng.gauss(0.001, 0.058), 2)
        prices.append(price)
        sizes.append(rng.randint(2, 2300))
    return prices, sizes


class Feed(Providers):
    def __init__(self, settings):
        # Even an accidentally added provider path must fail without network I/O.
        super().__init__(settings, transport=httpx.MockTransport(self.forbid))
        self.tape = {s: series(s, p) for s, p in SYMBOLS.items()}
        self.started = None

    def forbid(self, request):
        raise AssertionError("replay has no upstream")

    def index(self):
        if self.started is None:
            self.started = time.monotonic()
        return min(TOTAL - 1, 193 * PER_MINUTE + int((time.monotonic() - self.started) / PERIOD))

    def now(self):
        return self.at(self.index()) + dt.timedelta(milliseconds=50)

    @staticmethod
    def at(i):
        return OPEN + dt.timedelta(seconds=i * 10)

    def trade(self, s, i):
        return dict(T="t", S=s, x="V", i=i + 1, p=self.tape[s][0][i], t=iso(self.at(i)))

    def bar(self, s, start, stop):
        prices, sizes = self.tape[s]
        ticks = prices[start:stop]
        return dict(T="b", S=s, t=iso(self.at(start)), o=ticks[0], h=max(ticks),
                    l=min(ticks), c=ticks[-1], v=sum(sizes[start:stop]))

    async def get(self, key, params):
        i = self.index()
        if key == "calendar":
            return [dict(date=d, open="09:30", close="16:00") for d in ["2026-12-17", DAY]]
        if key == "snapshots":
            return {s: dict(latestTrade=self.trade(s, i), dailyBar=self.bar(s, 0, i + 1),
                            prevDailyBar=dict(t="2026-12-17T05:00:00Z", c=SYMBOLS[s]))
                    for s in params["symbols"].split(",") if s in SYMBOLS}
        if key == "bars":
            s = params["symbols"]
            step = {"1Min": 6, "5Min": 30}.get(params["timeframe"])
            if s in SYMBOLS and step:
                return {"bars": {s: [self.bar(s, j, j + step) for j in range(0, i - step + 1, step)]}}
        if key == "assets":
            return [{"class": "us_equity", "status": "active", "symbol": s, "name": "模拟回放 " + s}
                    for s in SYMBOLS]
        raise Upstream("replay_scope")

    @asynccontextmanager
    async def open_stream(self):
        yield TapeSocket(self)

    async def authenticate(self, ws):
        pass


class TapeSocket:
    def __init__(self, feed):
        self.feed, self.last = feed, feed.index()
        self.active = set()
        self.ack = False

    async def send(self, raw):
        request = json.loads(raw)
        symbols = set(request["trades"]) & set(SYMBOLS)
        if request["action"] == "subscribe":
            self.active.update(symbols)
        else:
            self.active.difference_update(symbols)
        self.ack = True

    async def recv(self):
        if self.ack:
            self.ack = False
            return json.dumps([dict(T="subscription", trades=sorted(self.active))])
        while self.feed.index() == self.last:
            await asyncio.sleep(0.1)
        now = self.feed.index()
        packet = []
        for i in range(self.last + 1, now + 1):
            for s in self.active:
                if i % PER_MINUTE == 0:
                    packet.append(self.feed.bar(s, i - PER_MINUTE, i))
                packet.append(self.feed.trade(s, i))
        self.last = now
        return json.dumps(packet)


def run(port, launch):
    with tempfile.TemporaryDirectory(prefix="tidal-replay-") as tmp, socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
        port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        public = Path(tmp) / "public"
        shutil.copytree(ROOT / "public/store", public / "store")
        html = (ROOT / "public/index.html").read_text()
        banner = f"""<meta http-equiv="Content-Security-Policy" content="connect-src 'self' ws://127.0.0.1:{port}">
        <style>body::before{{content:'模拟回放 · 非真实行情 · 约 5 秒 / 分钟线';display:block;
        position:fixed;z-index:99999;top:0;left:0;width:100%;background:#fcd535;color:#16181d;
        text-align:center;line-height:26px;font-size:13px;font-weight:600;pointer-events:none}}
        html body{{padding-top:26px}}.app header.top{{top:26px}}
        .watch-market-identity h2 small{{display:none}}
        .watch-market-identity h2::after{{content:'模拟';color:#fcd535;font-size:12px;white-space:nowrap}}</style>"""
        (public / "index.html").write_text(html.replace("</head>", banner + "</head>", 1))
        cfg = Settings(Path(tmp) / "replay.db", public=public, origin=url)
        feed = Feed(cfg)
        app = create_app(cfg, feed)
        lifespan = app.router.lifespan_context
        entry = url + "/tidal-macro/#stock?symbol=NVDA"

        @asynccontextmanager
        async def start(app):
            async with lifespan(app):
                app.state.history.now = feed.now
                app.state.store.replace(0, list(SYMBOLS))
                print("模拟回放，仅供交互测试。按 Control+C 关闭。", entry, flush=True)
                if launch:
                    asyncio.get_running_loop().call_later(0.5, webbrowser.open, entry)
                yield

        app.router.lifespan_context = start
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False,
                                              proxy_headers=False, ws_max_size=16384))
        with patch("backend.realtime.clock", feed.now), patch("backend.providers.clock", feed.now):
            server.run(sockets=[sock])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    try:
        run(args.port, args.open)
    except KeyboardInterrupt:
        pass
