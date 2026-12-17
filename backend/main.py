"""Private watchlist API. Construct with uvicorn backend.main:create_app --factory."""

import asyncio
from contextlib import asynccontextmanager
import ipaddress
import json
from urllib.parse import urlsplit
import anyio
from fastapi import FastAPI, Request, WebSocket
from starlette.websockets import WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from .config import Settings
from .market import SYMBOL, RANGES, clock, instant, iso
from .providers import Providers, Upstream
from .realtime import Hub
from .storage import Store, Conflict
from .history_service import History
from .session_quotes import SessionQuotes


def error(kind, status):
    return JSONResponse({"error": kind}, status_code=status)


def valid_symbols(xs, max_count=100):
    return (
        isinstance(xs, list)
        and len(xs) <= max_count
        and all(isinstance(s, str) and SYMBOL.fullmatch(s) for s in xs)
        and len(set(xs)) == len(xs)
    )


class PrivateAccess:
    """Host + socket peer + exact Origin. Tailscale Serve mode also requires its trusted identity."""

    def __init__(self, app, settings):
        self.app = app
        self.cfg = settings

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        cfg = self.cfg
        u = urlsplit(cfg.origin)
        buckets = {}
        for k, v in scope["headers"]:
            buckets.setdefault(k, []).append(v.decode("latin1"))

        def one(key):
            a = buckets.get(key, [])
            return a[0] if len(a) == 1 else None

        try:
            local = ipaddress.ip_address(
                (scope.get("client") or ("", 0))[0]
            ).is_loopback
        except ValueError:
            local = False
        ws = scope["type"] == "websocket"
        write = scope.get("method") not in ("HEAD", "GET")
        allowed = (
            local
            and one(b"host") == u.netloc
            and one(b"sec-fetch-site") != "cross-site"
        )
        if u.scheme == "https":
            allowed = allowed and one(b"tailscale-user-login") == cfg.owner
        origins = buckets.get(b"origin", [])
        if origins or ws or write:
            allowed = allowed and origins == [cfg.origin]
        if not allowed:
            if ws:
                return await send({"type": "websocket.close", "code": 1008})
            return await error("forbidden", 403)(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = list(message["headers"]) + [
                    (b"cache-control", b"private, no-store"),
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"no-referrer"),
                ]
            await send(message)

        await self.app(scope, receive, private_send)


def create_app(settings=None, provider=None):
    cfg = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app):
        db = Store(cfg.database)
        p = provider or Providers(cfg)
        h = Hub(p, db, cfg.stream_limit)
        app.state.store = db
        app.state.provider = p
        app.state.hub = h
        history = History(db, p) if isinstance(p, Providers) else None
        app.state.history = history
        h.history = history
        if history:
            h.session_quotes = SessionQuotes(db, p, history)
        if history and cfg.key and cfg.secret:
            history.start(lambda: [*h.desired(), *db.watchlist()["symbols"]])
        try:
            yield
        finally:
            if history:
                await history.close()
            await h.close()
            await p.close()
            db.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(PrivateAccess, settings=cfg)
    directory_lock = asyncio.Lock()

    @app.exception_handler(Upstream)
    async def upstream_error(request, exc):
        return error(exc.kind, exc.status)

    @app.get("/api/v1/health")
    async def health():
        h = app.state.hub
        db = app.state.store
        db.db.execute("SELECT version FROM list_meta WHERE id=1").fetchone()
        return {
            "apiVersion": 1,
            "mode": "personal",
            "db": "ok",
            "stream": h.state,
            "reason": h.reason,
            "lastSync": h.last_sync,
            "feed": "iex",
        }

    @app.get("/api/v1/watchlist")
    async def get_list():
        return app.state.store.watchlist()

    @app.put("/api/v1/watchlist")
    async def save_list(req: Request):
        if (
            req.headers.get("content-type", "").split(";")[0].strip()
            != "application/json"
        ):
            return error("json_required", 415)
        body = bytearray()
        async for c in req.stream():
            if len(c) + len(body) > 8192:
                return error("body_limit", 413)
            body.extend(c)
        try:
            data = json.loads(body)
        except (ValueError, UnicodeError):
            return error("invalid_json", 400)
        if (
            not isinstance(data, dict)
            or set(data) != {"version", "symbols"}
            or type(data["version"]) is not int
            or data["version"] < 0
            or not valid_symbols(data["symbols"])
        ):
            return error("invalid_watchlist", 400)
        try:
            result = app.state.store.replace(data["version"], data["symbols"])
            if app.state.history:
                app.state.history.wake()
            return result
        except Conflict as exc:
            return JSONResponse(
                dict(exc.current, error="version_conflict"), status_code=409
            )

    @app.get("/api/v1/search")
    async def search(q: str = ""):
        q = q.strip()
        if not 1 <= len(q) <= 80:
            return error("invalid_query", 400)
        db = app.state.store
        p = app.state.provider
        reason = None
        async with directory_lock:
            updated = instant(db.get_meta("assets_time"))
            if not updated or (clock() - updated).total_seconds() > 86400:
                try:
                    rows = await p.assets()
                    if not rows:
                        raise Upstream("empty_asset_directory")
                    db.save_assets(rows, iso(clock()))
                except Upstream as exc:
                    if not updated:
                        raise
                    reason = exc.kind
        return {
            "items": db.search(q),
            "asOf": db.get_meta("assets_time"),
            "isStale": bool(reason),
            "error": reason,
        }

    @app.get("/api/v1/quotes")
    async def quotes(symbols: str = ""):
        xs = symbols.split(",")
        if len(symbols) > 650 or not valid_symbols(xs, 50):
            return error("invalid_symbols", 400)
        return {"items": await app.state.hub.snapshots(xs)}

    @app.get("/api/v1/stocks/{symbol}/bars")
    async def bars(symbol: str, range: str = "1D"):
        if not SYMBOL.fullmatch(symbol) or range not in RANGES:
            return error("invalid_range_or_symbol", 400)
        if app.state.history:
            return await app.state.history.get(symbol, range)
        return await app.state.provider.history(symbol, range)

    @app.get("/api/v1/stocks/{symbol}/profile")
    async def profile(symbol: str):
        if not SYMBOL.fullmatch(symbol):
            return error("invalid_symbol", 400)
        return await app.state.provider.profile(symbol)

    @app.get("/api/v1/stocks/{symbol}/52-week")
    async def week52(symbol: str):
        if not SYMBOL.fullmatch(symbol):
            return error("invalid_symbol", 400)
        return await app.state.provider.week52(symbol)

    @app.get("/api/v1/stocks/{symbol}/news")
    async def news(symbol: str):
        if not SYMBOL.fullmatch(symbol):
            return error("invalid_symbol", 400)
        return await app.state.provider.news(symbol)

    @app.websocket("/ws/v1/quotes")
    async def socket(ws: WebSocket):
        h = app.state.hub
        try:
            peer = h.add()
        except Upstream:
            await ws.close(code=1013)
            return

        async def produce():
            while True:
                try:
                    msg = await asyncio.wait_for(peer.queue.get(), 20)
                except TimeoutError:
                    peer.emit({"type": "heartbeat", "stream": h.state})
                    continue
                await ws.send_json(msg)
                if msg["type"] == "reset":
                    await ws.close(code=1013)
                    return

        async def consume():
            while True:
                ev = await ws.receive()
                if ev["type"] == "websocket.disconnect":
                    return
                raw = ev.get("text")
                if not isinstance(raw, str) or len(raw) > 8192:
                    await ws.close(code=1009)
                    return
                try:
                    msg = json.loads(raw)
                except ValueError:
                    msg = None
                if (
                    not isinstance(msg, dict)
                    or set(msg) != {"type", "requestId", "symbols"}
                    or msg["type"] not in ("subscribe", "unsubscribe")
                    or not isinstance(msg["requestId"], str)
                    or len(msg["requestId"]) > 64
                    or not valid_symbols(msg["symbols"])
                ):
                    peer.emit({"type": "error", "reason": "invalid_request"})
                    continue
                before = set(peer.symbols)
                if msg["type"] == "subscribe":
                    additions = [s for s in msg["symbols"] if s not in before]
                    if len(additions) + len(before) > 100:
                        peer.emit({"type": "error", "reason": "symbol_limit"})
                        continue
                    if additions:
                        rows = await h.snapshots(additions)
                        peer.emit({"type": "snapshot", "items": rows})
                h.select(peer, msg["type"], msg["symbols"], msg["requestId"])

        tasks = []
        try:
            await ws.accept()
            tasks.append(asyncio.create_task(consume()))
            tasks.append(asyncio.create_task(produce()))
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for t in done:
                if not t.cancelled():
                    t.result()
        except WebSocketDisconnect:
            # A normal transport disconnect while producing is equivalent to
            # a websocket.disconnect message while consuming.
            pass
        finally:
            # No await before giving back the slot: both accept and AnyIO
            # server/lifespan cancellation can be interrupted at any checkpoint.
            h.remove(peer)
            for t in tasks:
                t.cancel()
            if tasks:
                with anyio.move_on_after(2, shield=True):
                    await asyncio.gather(*tasks, return_exceptions=True)

    if cfg.public:
        public = cfg.public.resolve()

        @app.get("/tidal-macro/")
        @app.get("/tidal-macro/index.html")
        async def index():
            f = public / "index.html"
            if f.is_symlink() or not f.is_file():
                return error("missing_bundle", 503)
            page = f.read_text(encoding="utf8")
            marker = '<meta name="tidal-watchlist-mode" content="private-v1">'
            if "</head>" not in page:
                return error("invalid_bundle", 503)
            return HTMLResponse(page.replace("</head>", marker + "</head>", 1))

        @app.get("/tidal-macro/store/{asset}")
        async def public_snapshot(asset: str):
            if asset not in (
                "market.json",
                "calendar.json",
                "news.json",
                "version.json",
                "report.json",
            ):
                return error("not_found", 404)
            f = public / "store" / asset
            if (
                not f.is_file()
                or f.is_symlink()
                or f.resolve().parent != public / "store"
            ):
                return error("snapshot_unavailable", 404)
            return FileResponse(f, media_type="application/json")

    return app
