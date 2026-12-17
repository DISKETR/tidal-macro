"""Opt-in, read-only private backend probe. Logs structural evidence, never prices or raw payloads.

Tests the provider -> server -> client boundary of an already running loopback deployment.
It never reads credentials, receives a custom URL, or makes a request to a broker.
"""

import argparse
import asyncio
import json
import math
import time
import httpx
from backend.market import instant, clock
from backend.providers import FixedDestinationConnect


def good_quote(q):
    return (
        isinstance(q, dict)
        and q.get("source") == "alpaca"
        and q.get("feed") == "iex"
        and q.get("isMock") is False
        and type(q.get("price")) in (float, int)
        and math.isfinite(q["price"])
        and q["price"] > 0
        and instant(q.get("eventTime")) is not None
    )


def fresh_regular_trade(packet):
    observed = instant(packet.get("eventTime"))
    return (
        good_quote(packet)
        and observed is not None
        and packet.get("session") == "regular"
        and packet.get("isStale") is False
        and 0 <= (clock() - observed).total_seconds() < 120
    )


def snapshot_count(response):
    return len(
        {
            q.get("symbol")
            for q in response["items"]
            if good_quote(q) and q.get("symbol") in ("MU", "TSLA")
        }
    )


async def probe(port, live):
    base = f"http://127.0.0.1:{port}"
    out = {}
    async with httpx.AsyncClient(
        base_url=base, trust_env=False, follow_redirects=False, timeout=40
    ) as c:
        for label, path, check in [
            (
                "health",
                "/api/v1/health",
                lambda x: int(x.get("apiVersion") == 1 and x.get("db") == "ok"),
            ),
            (
                "snapshots",
                "/api/v1/quotes?symbols=MU,TSLA",
                snapshot_count,
            ),
            (
                "history",
                "/api/v1/stocks/MU/bars?range=1W",
                lambda x: len(x["bars"]) if x.get("feed") == "iex" else 0,
            ),
            (
                "profile",
                "/api/v1/stocks/MU/profile",
                lambda x: int(isinstance(x.get("profile"), dict)),
            ),
            ("news", "/api/v1/stocks/MU/news", lambda x: len(x["items"])),
        ]:
            try:
                res = await c.get(path)
                item = {"http": res.status_code}
                out[label] = item
                if res.status_code == 200:
                    count = check(res.json())
                    item.update(
                        count=count,
                        status="pass"
                        if (
                            (label == "snapshots" and count == 2)
                            or (label != "snapshots" and (count > 0 or label == "news"))
                        )
                        else "no_data",
                    )
                else:
                    item["status"] = "unavailable"
            except (ValueError, KeyError, TypeError, httpx.HTTPError):
                out[label] = {"status": "unavailable"}
    if live:
        out["ws"] = {
            "status": "no_trade",
            "subscriptionAcknowledged": False,
            "tradeSeen": False,
        }
        try:
            async with FixedDestinationConnect(
                f"ws://127.0.0.1:{port}/ws/v1/quotes",
                origin=base,
                proxy=None,
                open_timeout=8,
                close_timeout=3,
            ) as ws:
                await ws.send(
                    json.dumps(
                        {
                            "type": "subscribe",
                            "requestId": "smoke",
                            "symbols": ["MU", "TSLA"],
                        }
                    )
                )
                end = time.monotonic() + 45
                while end > time.monotonic():
                    packet = json.loads(
                        await asyncio.wait_for(
                            ws.recv(), max(0.01, end - time.monotonic())
                        )
                    )
                    if packet.get("type") == "ack" and set(packet.get("active", [])) & {
                        "MU",
                        "TSLA",
                    }:
                        out["ws"]["subscriptionAcknowledged"] = True
                    if (
                        packet.get("type") == "trade"
                        and packet.get("symbol") in ("MU", "TSLA")
                        and fresh_regular_trade(packet)
                    ):
                        out["ws"]["tradeSeen"] = True
                        if out["ws"]["subscriptionAcknowledged"]:
                            out["ws"]["status"] = "pass"
                            break
        except TimeoutError:
            pass
        except Exception:
            out["ws"]["status"] = "unavailable"  # no exception message/URL/frames
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--loopback-port", required=True, type=int)
    ap.add_argument("--mode", required=True, choices=("rest-only", "market-hours"))
    args = ap.parse_args()
    if not 1 <= args.loopback_port <= 65535:
        ap.error("invalid port")
    out = asyncio.run(probe(args.loopback_port, args.mode == "market-hours"))
    print(json.dumps(out, sort_keys=True))
    # Finnhub optional: show its failures independently.
    return (
        0
        if all(
            out.get(k, {}).get("status") == "pass"
            for k in (
                ["health", "snapshots", "history", "ws"]
                if args.mode == "market-hours"
                else ["health", "snapshots", "history"]
            )
        )
        else 1
    )


if __name__ == "__main__":
    raise SystemExit(main())
