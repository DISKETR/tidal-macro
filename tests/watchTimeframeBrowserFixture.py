"""Produce real private-route/SQLite wires from fake regular history only. No provider I/O."""
import asyncio
import datetime as dt
import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from backend.config import Settings
from backend.main import create_app
from backend.market import instant, iso
from backend.providers import Providers

FRIDAY = "2026-11-27"
OPEN = instant(FRIDAY + "T14:30:00Z")
CLOSE = instant(FRIDAY + "T18:00:00Z")
DATES = ["2026-11-23", "2026-11-24", "2026-11-25", FRIDAY]
FAKE_MINOR = -1

def raw(t, i, marker=0):
    o = 100 + (i % 29) / 4 + marker
    return dict(t=iso(t), o=o, h=o + 3, l=o - 2, c=o + 1.25, v=0 if i % 13 == 0 else 100 + i * 3)

async def suite(store):
    cfg = Settings(Path(store) / "test-only.db")
    calls = []
    offered = {}
    def response(request):
        p = dict(request.url.params)
        path = request.url.path
        calls.append([request.method, request.url.host, path, p])
        if (request.method, request.url.host, path) == ("GET", "paper-api.alpaca.markets", "/v2/calendar"):
            return httpx.Response(200, json=[dict(date=d, open="09:30", close="13:00" if d==FRIDAY else "16:00") for d in DATES])
        assert (request.method, request.url.host, path) == ("GET", "data.alpaca.markets", "/v2/stocks/bars")
        assert p["feed"] == "iex" and p["adjustment"] == "raw"
        k = p["symbols"]
        step = {"1Min": 1, "5Min": 5}.get(p["timeframe"])
        assert step
        result = []
        for day in ([FRIDAY] if step == 1 else DATES):
            op = instant(day + "T14:30:00Z")
            available = (210 if day == FRIDAY else 390) // step
            if k == "NVDA" and step == 1:
                missing = {67, 68, 69}
            else:
                missing = set()
            result.extend(raw(op + dt.timedelta(minutes=step*i), i, 15 if k=="TSLA" else 0) for i in range(available) if i not in missing)
            # Unsolicited observations before, at and after exchange hours, each carrying an unmistakable fake value.
            for n in (-step, available*step, available*step+step):
                result.append(raw(op + dt.timedelta(minutes=n), 3000+n, 1500))
            if k=="NVDA" and step==5 and day==FRIDAY:
                result.append(raw(op+dt.timedelta(minutes=80), 16, 1500))
        result.sort(key=lambda b:b["t"])
        offered[k+"/"+p["timeframe"]]=result
        return httpx.Response(200, json={"bars":{k:result}})

    # Real app, on-disk SQLite in a temporary directory, only MockTransport fake providers.
    app = create_app(cfg, Providers(replace(cfg,key="fixture-key",secret="fixture-secret"), transport=httpx.MockTransport(response)))
    async with app.router.lifespan_context(app):
        app.state.history.now=lambda:instant(FRIDAY+"T22:31:00Z")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app,client=("127.0.0.1",32101)),base_url=cfg.origin) as http:
            replies = {}
            for symbol, window in (("NVDA","1D"),("NVDA","1W"),("TSLA","1D")):
                r=await http.get(f"/api/v1/stocks/{symbol}/bars",params={"range":window})
                assert r.status_code==200 and r.headers["cache-control"]=="private, no-store",r.text
                h=r.json()
                assert h["requestedEnd"]==iso(CLOSE) and h["regularCalendar"]["sessions"][-1]["closesAt"]==iso(CLOSE)
                assert all(b["high"]<1500 for b in h["bars"] if b["time"] not in h["regularBarEvidence"]["conflictingTimes"])
                assert all(instant(b["time"])<CLOSE for b in h["bars"])
                replies[symbol+"/"+window]=h
            conn=app.state.history.db.db
            db_rows=conn.execute("SELECT COUNT(*) FROM market_bars").fetchone()[0]
            assert db_rows>=500
            return dict(wires=replies,offered=offered,dbRows=db_rows,providerMockCalls=calls,
                        opens=iso(OPEN),closes=iso(CLOSE))
if __name__=="__main__":
    with TemporaryDirectory() as tmp:
        print(json.dumps(asyncio.run(suite(tmp))))
