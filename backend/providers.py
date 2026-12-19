"""Read-only upstream adapters. Every endpoint and authorization destination is fixed."""

import asyncio
import datetime as dt
import json
import logging
import time
from collections import OrderedDict, deque
from urllib.parse import urlsplit
import httpx
import websockets
from .market import (
    NY,
    SYMBOL,
    UTC,
    bar,
    clock,
    instant,
    iso,
    matches_symbol,
    number,
    quote,
    session,
    sessions,
    strict_regular_calendar,
)

from .week52 import FRESH_SECONDS, STALE_SECONDS, read_metric
from .history_read_evidence import ReadBars, MAX_REGULAR_PROOF_ROWS
from .trade_integrity import SnapshotBatch, Rejected, ref, update_fault


class FixedDestinationConnect(websockets.connect):
    """Pinned websockets v16 hook: never change the original TLS destination."""

    def process_redirect(self, exc):
        return exc


class Upstream(Exception):
    def __init__(self, kind, status=503):
        self.kind = kind
        self.status = status


def failure(status):
    return Upstream(
        {
            401: "provider_auth",
            403: "feed_not_entitled",
            406: "connection_limit",
            429: "provider_rate_limit",
        }.get(status, "provider_unavailable"),
        429 if status == 429 else 503,
    )


def stream_error(code):
    return Upstream(
        {
            401: "provider_auth",
            402: "provider_auth",
            403: "provider_auth",
            404: "stream_auth_timeout",
            405: "symbol_limit",
            406: "connection_limit",
            409: "feed_not_entitled",
            429: "provider_rate_limit",
        }.get(code, "stream_unavailable")
    )


def valid_link(v):
    if not isinstance(v, str) or len(v) > 2000:
        return None
    try:
        u = urlsplit(v)
    except ValueError:
        return None
    return (
        v
        if u.scheme == "https" and u.hostname and not u.username and not u.password
        else None
    )


class Providers:
    FINNHUB = frozenset(("profile", "news", "week52"))
    ENDPOINTS = {
        "calendar": ("https://paper-api.alpaca.markets", "/v2/calendar"),
        "assets": ("https://paper-api.alpaca.markets", "/v2/assets"),
        "snapshots": ("https://data.alpaca.markets", "/v2/stocks/snapshots"),
        "bars": ("https://data.alpaca.markets", "/v2/stocks/bars"),
        "profile": ("https://finnhub.io", "/api/v1/stock/profile2"),
        "news": ("https://finnhub.io", "/api/v1/company-news"),
        "week52": ("https://finnhub.io", "/api/v1/stock/metric"),
    }

    def __init__(self, settings, transport=None):
        self.cfg = settings
        self.client = httpx.AsyncClient(
            timeout=12,
            follow_redirects=False,
            trust_env=settings.network == "system",
            transport=transport,
        )
        self.limits = {"alpaca": deque(), "finnhub": deque()}
        self.deadline = {}
        self.cache = OrderedDict()
        self.fin_token_epoch = 0
        self.fin_kind_epoch = dict.fromkeys(self.FINNHUB, 0)
        self.cal = {}
        self.calendar_projection = None
        self.cal_span = None
        self.cal_lock = asyncio.Lock()

    async def close(self):
        await self.client.aclose()

    def fin_epoch(self, kind):
        return self.fin_token_epoch, self.fin_kind_epoch[kind]

    def assert_fin_epoch(self, kind, stamp):
        if self.fin_token_epoch != stamp[0]:
            raise Upstream("provider_auth")
        if self.fin_kind_epoch[kind] != stamp[1]:
            raise Upstream("feed_not_entitled")

    def revoke_fin(self, kind, token_wide):
        # Observed 401 applies to the shared token; a 403 is conservatively
        # scoped to the entire requested endpoint (not assumed symbol-only).
        if token_wide:
            self.fin_token_epoch += 1
        else:
            self.fin_kind_epoch[kind] += 1
        for key in tuple(self.cache):
            if key[0] in (self.FINNHUB if token_wide else (kind,)):
                self.cache.pop(key, None)

    async def get(self, key, params):
        host, path = self.ENDPOINTS[key]
        fin = key in self.FINNHUB
        stamp = self.fin_epoch(key) if fin else None
        source = "finnhub" if fin else "alpaca"
        if (fin and not self.cfg.finnhub) or (
            not fin and not (self.cfg.key and self.cfg.secret)
        ):
            raise Upstream("provider_not_configured")
        now = time.monotonic()
        budget = self.limits[source]
        while budget and budget[0] <= now - 60:
            budget.popleft()
        if now < self.deadline.get(source, 0) or len(budget) >= (55 if fin else 180):
            raise Upstream("provider_rate_limit", 429)
        budget.append(now)
        headers = (
            {"X-Finnhub-Token": self.cfg.finnhub}
            if fin
            else {
                "APCA-API-KEY-ID": self.cfg.key,
                "APCA-API-SECRET-KEY": self.cfg.secret,
            }
        )
        try:
            async with self.client.stream(
                "GET", host + path, params=params, headers=headers
            ) as resp:
                status = resp.status_code
                if fin:
                    self.assert_fin_epoch(key, stamp)
                    if status in (401, 403):
                        self.revoke_fin(key, token_wide=status == 401)
                if status != 200:
                    if status == 429:
                        # A cooldown starts when the provider replies, not
                        # when an in-flight concurrent request was sent.
                        self.deadline[source] = max(
                            self.deadline.get(source, 0), time.monotonic() + 60
                        )
                    if key == "week52":
                        if 300 <= status < 400:
                            raise Upstream("provider_redirect_rejected")
                        if status == 404:
                            raise Upstream("metric_not_available", 404)
                        if status not in (401, 403, 429) and not 500 <= status <= 599:
                            raise Upstream("metric_request_rejected")
                    raise failure(status)
                raw = bytearray()
                async for part in resp.aiter_bytes():
                    if len(raw) + len(part) > 16_000_000:
                        raise Upstream("provider_response_limit")
                    raw.extend(part)
                if fin:
                    # A body can be delayed even after response headers arrived.
                    self.assert_fin_epoch(key, stamp)
                try:
                    return json.loads(raw)
                except (ValueError, UnicodeError):
                    if key == "week52":
                        raise Upstream("metric_incomplete") from None
                    raise
        except (httpx.HTTPError, ValueError, UnicodeError) as exc:
            if fin:
                self.assert_fin_epoch(key, stamp)
            if key == "week52" and not isinstance(exc, httpx.TimeoutException):
                raise Upstream("metric_request_rejected") from None
            raise Upstream("provider_unavailable") from None

    async def calendar(self, now):
        day = now.astimezone(NY).date()
        async with self.cal_lock:
            if self.cal_span == day:
                return self.cal
            try:
                rows = await self.get(
                    "calendar",
                    {
                        "start": str(day - dt.timedelta(days=21)),
                        "end": str(day + dt.timedelta(days=1)),
                    },
                )
                if not isinstance(rows, list):
                    raise Upstream("invalid_calendar")
                found = sessions(rows)
                if not found:
                    raise Upstream("invalid_calendar")
                proof = strict_regular_calendar(rows)
                # Bind the raw attestations to the very same normalized map;
                # History's existing SQLite fallback cannot recreate them.
                self.calendar_projection = (found, proof) if proof is not None else None
                self.cal = found
                self.cal_span = day
            except Upstream:
                # Older records still classify their own dates only.
                if not self.cal:
                    raise
            return self.cal

    async def assets(self):
        rows = await self.get(
            "assets", {"status": "active", "asset_class": "us_equity"}
        )
        if not isinstance(rows, list):
            raise Upstream("invalid_asset_directory")
        return [
            (
                r["symbol"],
                str(r.get("name") or r["symbol"])[:180],
                str(r.get("exchange") or "")[:30],
            )
            for r in rows
            if isinstance(r, dict)
            and SYMBOL.fullmatch(str(r.get("symbol", "")))
            and r.get("status") == "active"
            and r.get("class") == "us_equity"
        ]

    async def snapshots(self, symbols):
        now = clock()
        try:
            cal = await self.calendar(now)
        except Upstream:
            cal = {}
        rows = await self.get(
            "snapshots", {"symbols": ",".join(symbols), "feed": "iex"}
        )
        if not isinstance(rows, dict):
            raise Upstream("invalid_snapshot")
        out = SnapshotBatch()
        for s in symbols:
            b = rows.get(s)
            if not matches_symbol(b, s):
                continue

            def obj(k):
                return b[k] if isinstance(b.get(k), dict) else {}

            trade = obj("latestTrade")
            # A mislabeled correction must not invalidate a different ticker.
            if not matches_symbol(trade, s):
                continue
            why = update_fault(trade)
            if why:
                at = instant(trade.get("t"))
                out.rejected[s] = Rejected(
                    ref(s, trade.get("x"), trade.get("i"), at),
                    at,
                    why,
                    number(trade.get("p"), positive=True),
                )
                continue
            q = quote(s, trade, obj("prevDailyBar"), obj("dailyBar"), cal, now)
            if q:
                out[s] = q
        return out

    async def cached(self, key, ttl, loader):
        now = time.monotonic()
        old = self.cache.get(key)
        if old and old[0] > now:
            return old[1]
        result = await loader()
        self.cache[key] = (now + ttl, result)
        self.cache.move_to_end(key)
        if len(self.cache) > 128:
            self.cache.popitem(last=False)
        return result

    async def history_bars(self, w, cal):
        start, end = instant(w.start), instant(w.end)
        params = {
            "symbols": w.symbol,
            "timeframe": w.timeframe,
            "feed": w.feed,
            "adjustment": w.adjustment,
            "start": w.start,
            "end": w.end,
            "limit": 1000,
            "sort": "asc",
        }
        seen = set()
        clean = {}
        check_regular = w.session_filter == "regular"
        conflicts = set()
        overflow = False
        for _ in range(50):
            data = await self.get("bars", params)
            if not isinstance(data, dict) or not isinstance(data.get("bars"), dict):
                raise Upstream("invalid_history")
            page = data["bars"].get(w.symbol, [])
            if not isinstance(page, list):
                raise Upstream("invalid_history")
            for x in page:
                # Exclude cross-symbol observations before storage, duplicate
                # resolution or issuance of any regular-minute evidence.
                if isinstance(x, dict) and not matches_symbol(x, w.symbol):
                    continue
                b = bar(x) if isinstance(x, dict) else None
                if b is None:
                    raise Upstream("invalid_history_row")
                t = instant(b["time"])
                if (
                    t < start
                    or t >= end
                    or (w.session_filter == "regular" and session(t, cal) != "regular")
                ):
                    continue
                key = b["time"]
                if check_regular and not overflow and key in clean and clean[key] != b:
                    if len(conflicts) >= MAX_REGULAR_PROOF_ROWS and key not in conflicts:
                        overflow = True
                    else:
                        conflicts.add(key)
                clean[key] = b  # unchanged legacy order/selection
                if check_regular and len(clean) > MAX_REGULAR_PROOF_ROWS:
                    overflow = True
            token = data.get("next_page_token")
            if not token:
                break
            if not isinstance(token, str) or len(token) > 2048 or token in seen:
                raise Upstream("invalid_pagination")
            seen.add(token)
            params["page_token"] = token
        else:
            raise Upstream("history_page_limit")
        rows = [clean[k] for k in sorted(clean)]
        return ReadBars(rows, conflicts, overflow) if check_regular else rows

    async def history(self, s, r):
        # Backward-compatible standalone provider method; application requests use History.
        from .history_service import plan

        now = clock()
        cal = await self.calendar(now) if r in ("1D", "1W") else {}
        w = plan(s, r, now, cal)
        rows = await self.history_bars(w, cal)
        return {
            "symbol": s,
            "range": r,
            "source": w.source,
            "feed": w.feed,
            "adjustment": w.adjustment,
            "timeframe": w.timeframe,
            "bars": rows,
            "requestedStart": w.start,
            "requestedEnd": w.end,
            "sessionFilter": w.session_filter,
        }

    async def profile(self, s):
        async def load():
            raw = await self.get("profile", {"symbol": s})
            if not isinstance(raw, dict):
                raise Upstream("invalid_profile")
            # Profile currency describes filings, not the denomination of
            # an independently verified market-cap value. Omit the metric.
            p = {
                k: raw[k]
                for k in (
                    "name",
                    "ticker",
                    "exchange",
                    "currency",
                    "country",
                    "finnhubIndustry",
                )
                if isinstance(raw.get(k), (str, int, float))
            }
            return {
                "symbol": s,
                "source": "finnhub",
                "profile": p if raw.get("ticker") == s else None,
            }

        return await self.cached(("profile", s), 86400, load)

    async def week52(self, symbol):
        # Only the verified result lives in the shared, bounded in-memory cache.
        key = ("week52", symbol)
        now = time.monotonic()
        old = self.cache.get(key)
        stamp = self.fin_epoch("week52")
        if old and old[0] > now:
            self.cache.move_to_end(key)
            return {**old[1], "status": "cached"}
        try:
            raw = await self.get("week52", {"symbol": symbol, "metric": "all"})
        except Upstream as exc:
            # That cached result belongs to the request's prior authorization.
            # Never reinsert or return it after new source permission evidence.
            self.assert_fin_epoch("week52", stamp)
            if (
                old
                and old[0] + STALE_SECONDS - FRESH_SECONDS > time.monotonic()
                and exc.kind in ("provider_rate_limit", "provider_unavailable")
            ):
                return {**old[1], "status": "stale", "reason": exc.kind}
            self.cache.pop(key, None)
            raise
        self.assert_fin_epoch("week52", stamp)
        result, reason = read_metric(symbol, raw, clock())
        if result is None:
            self.cache.pop(key, None)
            return {
                "symbol": symbol,
                "source": "finnhub",
                "status": "unavailable",
                "reason": reason,
            }
        self.cache[key] = (time.monotonic() + FRESH_SECONDS, result)
        self.cache.move_to_end(key)
        if len(self.cache) > 128:
            self.cache.popitem(last=False)
        return {**result, "status": "fresh"}

    async def news(self, s):
        async def load():
            d = clock().date()
            raw = await self.get(
                "news",
                {"symbol": s, "from": str(d - dt.timedelta(days=7)), "to": str(d)},
            )
            if not isinstance(raw, list):
                raise Upstream("invalid_news")
            items = []
            seen = set()
            for x in raw:
                if not isinstance(x, dict):
                    continue
                url = valid_link(x.get("url"))
                if not url or url in seen or not isinstance(x.get("headline"), str):
                    continue
                stamp = x.get("datetime")
                if type(stamp) is not int or not 0 < stamp < 4102444800:
                    continue
                seen.add(url)
                items.append(
                    {
                        "headline": x["headline"][:300],
                        "url": url,
                        "source": str(x.get("source", ""))[:80],
                        "time": iso(dt.datetime.fromtimestamp(stamp, UTC)),
                    }
                )
                if len(items) == 30:
                    break
            return {"symbol": s, "items": items, "source": "finnhub"}

        return await self.cached(("news", s), 600, load)

    def open_stream(self):
        if not self.cfg.key or not self.cfg.secret:
            raise Upstream("provider_not_configured")

        # Build no URLs from user input; never emit authentication frames in debug logs.
        logger = logging.Logger("private-market-stream", level=logging.CRITICAL + 1)
        logger.propagate = False
        return FixedDestinationConnect(
            "wss://stream.data.alpaca.markets/v2/iex",
            proxy=True if self.cfg.network == "system" else None,
            compression=None,
            open_timeout=10,
            close_timeout=3,
            max_size=1048576,
            logger=logger,
        )

    async def authenticate(self, ws):
        async def expect(msg):
            raw = json.loads(await asyncio.wait_for(ws.recv(), 10))
            if not isinstance(raw, list):
                raise Upstream("stream_protocol")
            for x in raw:
                if x.get("T") == "error":
                    raise stream_error(x.get("code"))
                if x.get("T") == "success" and x.get("msg") == msg:
                    return
            raise Upstream("stream_protocol")

        await expect("connected")
        await ws.send(
            json.dumps(
                {"action": "auth", "key": self.cfg.key, "secret": self.cfg.secret}
            )
        )
        await expect("authenticated")
