"""Alpaca trade identity and durable cancellation barriers, scoped to the private IEX feed."""

from dataclasses import dataclass
import re
from .market import NY, SYMBOL, instant
from .trade_time import original_window


@dataclass(frozen=True)
class TradeRef:
    symbol: str
    exchange: str
    day: str
    ident: int

    def values(self):
        # SQLite INTEGER is signed. This bijection preserves every existing low-half key.
        signed = self.ident if self.ident < 2**63 else self.ident - 2**64
        return (self.symbol, self.exchange, self.day, signed)


def valid_trade_id(value):
    return type(value) is int and 0 <= value < 2**64


def ref(symbol, exchange, ident, when):
    if (
        not isinstance(symbol, str)
        or not SYMBOL.fullmatch(symbol)
        or not isinstance(exchange, str)
        or not re.fullmatch(r"[A-Z0-9]", exchange)
        or not valid_trade_id(ident)
        or when is None
    ):
        return None
    return TradeRef(symbol, exchange, str(when.astimezone(NY).date()), ident)


def quote_ref(q):
    if not q or (q.get("source"), q.get("feed")) != ("alpaca", "iex"):
        return None
    return ref(
        q.get("symbol"),
        q.get("tradeExchange"),
        q.get("tradeId"),
        instant(q.get("eventTime")),
    )


def public_quote(q):
    event = original_window(q.get("eventTime"), q.get("sourceEventAt"))
    packet = {
        k: v
        for k, v in q.items()
        if k
        not in ("tradeExchange", "tradeId", "sourceEventAt", "sameExecutionCorrection")
    }
    if event:
        packet["eventOrder"] = event.public()
        if q.get("sameExecutionCorrection"):
            packet["eventOrder"]["sameExecutionCorrected"] = True
    return packet


def update_fault(trade):
    if "u" not in trade or trade["u"] == "corrected":
        return None
    if trade["u"] == "canceled":
        return "trade_canceled"
    if trade["u"] == "incorrect":
        return "trade_incorrect"
    return "unknown_trade_update"


@dataclass(frozen=True)
class Rejected:
    ref: TradeRef | None
    event_at: object
    reason: str
    price: float | None = None
    source_event_at: str | None = None


class SnapshotBatch(dict):
    # Preserve existing mapping behavior for callers without exposing invalid prices.
    def __init__(self):
        super().__init__()
        self.rejected = {}


class TradeIntegrity:
    def __init__(self, store):
        self.s = store
        self.db = store.db
        self.db.executescript("""
          CREATE TABLE IF NOT EXISTS invalid_iex_trades(
             symbol TEXT,exchange TEXT,day TEXT,trade_id INTEGER,reason TEXT,
             PRIMARY KEY(symbol,exchange,day,trade_id));
          CREATE TABLE IF NOT EXISTS quote_integrity(
             symbol TEXT PRIMARY KEY,revision INTEGER NOT NULL,reason TEXT);
        """)

    def state(self, s):
        row = self.db.execute(
            "SELECT revision,reason FROM quote_integrity WHERE symbol=?", (s,)
        ).fetchone()
        return (row["revision"], row["reason"]) if row else (0, None)

    def invalid(self, key):
        return bool(
            key
            and self.db.execute(
                """SELECT 1 FROM invalid_iex_trades
            WHERE symbol=? AND exchange=? AND day=? AND trade_id=?""",
                key.values(),
            ).fetchone()
        )

    def mark(self, s, key, reason, hide):
        with self.s.tx():
            if key:
                self.db.execute(
                    "INSERT OR IGNORE INTO invalid_iex_trades VALUES(?,?,?,?,?)",
                    (*key.values(), reason),
                )
            if not hide:
                return None
            rev, old = self.state(s)
            if old:
                return rev
            rev += 1
            self.db.execute(
                "INSERT OR REPLACE INTO quote_integrity VALUES(?,?,?)", (s, rev, reason)
            )
            self.db.execute("DELETE FROM quotes WHERE symbol=?", (s,))
            return rev

    def recover(self, s):
        with self.s.tx():
            rev, reason = self.state(s)
            if reason:
                rev += 1
                self.db.execute(
                    "UPDATE quote_integrity SET revision=?,reason=NULL WHERE symbol=?",
                    (rev, s),
                )
            return rev

    def packet(self, s):
        rev, reason = self.state(s)
        return (
            {
                "symbol": s,
                "error": reason,
                "invalidateQuote": True,
                "quoteRevision": rev,
            }
            if reason
            else None
        )
