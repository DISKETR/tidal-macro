"""Optional same-feed IEX session views, not an expansion to consolidated US coverage."""

import datetime as dt
import math
from .market import NY, instant, iso, number, observation_fault, trade_observation_fault
from .trade_time import (
    event_window,
    more_precise,
    ordering,
    original_window,
    same_reported_time,
)
from .history_service import plan
from .trade_integrity import TradeIntegrity, TradeRef, quote_ref

PHASES = ("regular", "pre", "post")
SOURCE = ("alpaca", "iex", "USD")
OPEN = dt.time(9, 30)
CLOSE = dt.time(16)
EXT_START = dt.time(8)
EXT_END = dt.time(17)
END_REFERENCE_MINS = 5
SCHEMA = """CREATE TABLE IF NOT EXISTS iex_session_quotes(
 symbol TEXT NOT NULL, trading_day TEXT NOT NULL, phase TEXT NOT NULL,
 source TEXT NOT NULL, feed TEXT NOT NULL, currency TEXT NOT NULL,
 event_at TEXT NOT NULL, price REAL NOT NULL,
 trade_exchange TEXT, trade_id INTEGER,
 PRIMARY KEY(symbol,trading_day,phase,source,feed,currency))"""


def phase_at(t, cal):
    now = t.astimezone(NY)
    period = cal.get(now.date())
    if period is None:
        return None
    op, close = period
    if op <= now < close:
        return "regular"
    # Published standing IEX equities bounds. On a special timetable, never
    # infer that shortened hours lengthen or move the after-hours trading window.
    if op.time() == OPEN and EXT_START <= now.time() < OPEN:
        return "pre"
    if (op.time(), close.time()) == (OPEN, CLOSE) and CLOSE <= now.time() < EXT_END:
        return "post"
    return None


def compare(price, baseline):
    change = price - baseline
    return {"change": change, "changePercent": change / baseline * 100}


class SessionQuotes:
    def __init__(self, store, provider, history):
        self.s = store
        self.p = provider
        self.history = history
        self.pending = {}
        self.integrity = TradeIntegrity(store)
        with store.tx():
            self.s.db.execute(SCHEMA)
            cols = {
                row["name"]
                for row in self.s.db.execute("PRAGMA table_info(iex_session_quotes)")
            }
            if "trade_exchange" not in cols:
                self.s.db.execute(
                    "ALTER TABLE iex_session_quotes ADD COLUMN trade_exchange TEXT"
                )
            if "trade_id" not in cols:
                self.s.db.execute(
                    "ALTER TABLE iex_session_quotes ADD COLUMN trade_id INTEGER"
                )
            self.s.db.execute("INSERT OR IGNORE INTO schema_migrations VALUES(3)")
            if "source_event_at" not in cols:
                self.s.db.execute(
                    "ALTER TABLE iex_session_quotes ADD COLUMN source_event_at TEXT"
                )
            if "source_update" not in cols:
                self.s.db.execute(
                    "ALTER TABLE iex_session_quotes ADD COLUMN source_update TEXT"
                )
            self.s.db.execute("INSERT OR IGNORE INTO schema_migrations VALUES(4)")

    def _stored(self, key):
        row = self.s.db.execute(
            """
            SELECT event_at,price,trade_exchange,trade_id,source_event_at,source_update
            FROM iex_session_quotes
            WHERE symbol=? AND trading_day=? AND phase=? AND source=? AND feed=? AND currency=?
        """,
            key,
        ).fetchone()
        return tuple(row) if row else None

    @staticmethod
    def _follows(candidate, old):
        a, b = event_window(candidate[0], candidate[4]), event_window(old[0], old[4])
        order = ordering(a, b)
        corrected = (
            candidate[2:4] == old[2:4]
            and candidate[5] == "same_execution_corrected"
            and not old[5]
            and same_reported_time(
                original_window(candidate[0], candidate[4]),
                original_window(old[0], old[4]),
            )
        )
        return order > 0 or (
            order == 0
            and (
                corrected
                or (
                    candidate[1:4] == old[1:4]
                    and more_precise(a, b)
                    and not (old[5] and candidate[5] != old[5])
                )
            )
        )

    def _retain(self, s, day, candidate, old):
        if not candidate:
            return False
        # Keep a newer invalidated pending identity as a withdrawal marker,
        # even if an older observed row exists. _latest_valid withholds it.
        # A separately validated candidate may recover from an older marker.
        return (
            not old
            or self._follows(candidate, old)
            or (not self._fault(s, day, candidate) and bool(self._fault(s, day, old)))
        )

    def read(self, s, day, phase):
        key = (s, str(day), phase, *SOURCE)
        saved = self._stored(key)
        current = self.pending.get(key)
        return current if self._retain(s, day, current, saved) else saved

    def _fault(self, s, day, entry):
        if not entry:
            return None
        ex, n = entry[2:4]
        if ex != "V" or n is None:
            return "unverified_trade_identity"
        if self.integrity.invalid(
            TradeRef(s, ex, str(day), n if n >= 0 else n + 2**64)
        ):
            return "trade_reverification_pending"
        return None

    def record(self, q, now):
        observed = instant(q.get("eventTime"))
        key = quote_ref(q)
        if not key or self.integrity.invalid(key):
            return
        if (
            trade_observation_fault(q.get("eventTime"), q.get("sourceEventAt"), now)
            or q.get("isMock") is not False
        ):
            return
        if (
            tuple(q.get(k) for k in ("source", "feed", "currency")) != SOURCE
            or key.exchange != "V"
        ):
            return
        if getattr(self.p, "cal_span", None) != now.astimezone(NY).date():
            return
        day = observed.astimezone(NY).date()
        phase = phase_at(observed, self.p.cal)
        if not phase or str(day) != q.get("tradingDate"):
            return
        price = number(q.get("price"), positive=True)
        if price is None:
            return
        k = (q["symbol"], str(day), phase, *SOURCE)
        stamp = iso(observed)
        old = self.read(q["symbol"], day, phase)
        identity = (key.exchange, key.values()[-1])
        source_time = q.get("sourceEventAt")
        same = (
            old
            and old[2:4] == identity
            and same_reported_time(
                original_window(stamp, source_time), original_window(old[0], old[4])
            )
        )
        flag = None
        if q.get("tradeUpdate") == "corrected":
            flag = (
                (old[5] or "same_execution_corrected") if same else "corrected_reported"
            )
        candidate = (stamp, price, *identity, source_time, flag)
        if self._retain(q["symbol"], day, candidate, old):
            self.pending[k] = candidate
            # A proved same-execution refinement may narrow a persisted
            # legacy clock. Save that proof before replacing the buffered row
            # with a subsequent execution from inside the old coarse window.
            if (
                old
                and ordering(
                    event_window(candidate[0], candidate[4]),
                    event_window(old[0], old[4]),
                )
                == 0
                and self._stored(k)
            ):
                self.flush()
            if len(self.pending) >= 180:
                self.flush()
            return True
        return False

    def flush(self):
        if not self.pending:
            return
        with self.s.tx():
            wanted = (
                (*k, *v)
                for k, v in self.pending.items()
                if self._retain(k[0], k[1], v, self._stored(k))
            )
            self.s.db.executemany(
                """INSERT INTO iex_session_quotes(
                    symbol,trading_day,phase,source,feed,currency,event_at,price,
                    trade_exchange,trade_id,source_event_at,source_update
                )
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT DO UPDATE SET event_at=excluded.event_at,price=excluded.price,
                    trade_exchange=excluded.trade_exchange,trade_id=excluded.trade_id,
                    source_event_at=excluded.source_event_at,source_update=excluded.source_update""",
                wanted,
            )
        self.pending.clear()

    def _latest_valid(self, s, day, phase, now, cal):
        v = self.read(s, day, phase)
        if not v or self._fault(s, day, v):
            return None
        t = instant(v[0])
        return (
            v
            if not trade_observation_fault(v[0], v[4], now)
            and t.astimezone(NY).date() == day
            and phase_at(t, cal) == phase
            else None
        )

    def _baseline(self, s, day, as_of, cal, now):
        if day is None or day not in cal:
            return None, "no_prior_verified_session"
        _, cl = cal[day]
        if cl > as_of:
            return None, "baseline_after_event"
        if not self.history:
            return None, "baseline_not_available"
        w = plan(s, "1D", cl, cal, day)
        cov = self.history.db.coverage(w)
        row = self.history.db.last_bar(w)
        holds = self.history.reviewed_windows(w)
        if holds and (
            not cov
            or not cov["reconciled"]
            or not self.history.checked_close(w, row, cov, holds)
        ):
            return None, "baseline_reverification_pending"
        if cov and cov["reconciled"] and cov["end_at"] >= iso(cl) and row:
            t = instant(row["time"])
            valid_price = number(row["close"], positive=True)
            if (
                valid_price is not None
                and not observation_fault(t, now)
                and phase_at(t, cal) == "regular"
                and 0 < (cl - t).total_seconds() <= 60 * END_REFERENCE_MINS
            ):
                return (
                    valid_price,
                    row["time"],
                    str(day),
                    "iex_reconciled_last_regular_minute",
                ), None
            return None, "baseline_not_near_regular_close"
        # A provisional regular trade is explicitly not used to assert a price change.
        trade = self._latest_valid(s, day, "regular", now, cal)
        if (
            trade
            and 0 < (cl - instant(trade[0])).total_seconds() <= 60 * END_REFERENCE_MINS
        ):
            return (
                trade[1],
                trade[0],
                str(day),
                "iex_provisional_last_regular_trade",
            ), "baseline_not_reconciled"
        return None, "no_regular_close_reference"

    def display(self, s, now):
        today = now.astimezone(NY).date()
        root = {
            "sessionDate": None,
            "sessionQuotesAt": iso(now),
            "sessionDateBasis": None,
            "sessionProvider": "alpaca",
            "sessionFeed": "iex",
            "sessionVenue": "IEXG",
            "sessionZone": "America/New_York",
            "sessionQuotes": dict.fromkeys(PHASES),
        }
        if getattr(self.p, "cal_span", None) != today:
            return dict(
                root, sessionQuoteStatus=dict.fromkeys(PHASES, "calendar_unavailable")
            )
        cal = self.p.cal
        if today in cal and (
            now.astimezone(NY).time() >= EXT_START or cal[today][0] <= now
        ):
            day = today
            reason = "current_calendar_session"
        else:
            eligible = [d for d, (op, cl) in cal.items() if d < today and op <= now]
            if not eligible:
                return dict(
                    root,
                    sessionQuoteStatus=dict.fromkeys(PHASES, "no_verified_session"),
                )
            day = max(eligible)
            reason = "previous_calendar_session"
        root.update(
            sessionDate=str(day), sessionDateBasis=reason, sessionQuoteStatus={}
        )
        prior = max((d for d in cal if d < day), default=None)
        op, cl = cal[day]
        # A listing exchange is not the execution venue. Explicitly exclude OTC identities.
        otc = self.s.identity(s).get("exchange", "").upper() in ("OTC", "OTCM", "PINK")
        for phase in PHASES:
            val = self._latest_valid(s, day, phase, now, cal)
            status = (
                self._fault(s, day, self.read(s, day, phase)) or "no_observed_iex_trade"
            )
            if otc:
                status = "unsupported_iex_instrument"
                val = None
            elif (phase == "post" and (op.time(), cl.time()) != (OPEN, CLOSE)) or (
                phase == "pre" and op.time() != OPEN
            ):
                status = "special_session_window_unverified"
                val = None
            elif phase == "regular" and op > now or phase == "post" and cl > now:
                status = "session_not_started"
                val = None
            elif val:
                basis, why = self._baseline(
                    s, day if phase == "post" else prior, instant(val[0]), cal, now
                )
                bprice, btime, bdate, bkind = basis or (None, None, None, None)
                out = {
                    "price": val[1],
                    "eventTime": val[0],
                    "tradingDate": str(day),
                    "session": phase,
                    "basis": "observed_iex_trade",
                    "source": "alpaca",
                    "feed": "iex",
                    "currency": "USD",
                    "venue": "IEXG",
                    "baselinePrice": bprice,
                    "baselineTime": btime,
                    "baselineDate": bdate,
                    "baselineKind": bkind,
                    "comparisonUnavailableReason": why,
                    "change": None,
                    "changePercent": None,
                }
                raw_order = original_window(val[0], val[4])
                if raw_order:
                    out["eventOrder"] = raw_order.public()
                    if val[5] == "same_execution_corrected":
                        out["eventOrder"]["sameExecutionCorrected"] = True
                if why is None:
                    changes = compare(val[1], bprice)
                    if all(math.isfinite(x) for x in changes.values()):
                        out.update(changes)
                    else:
                        out["comparisonUnavailableReason"] = "nonfinite_comparison"
                root["sessionQuotes"][phase] = out
                status = "observed"
            root["sessionQuoteStatus"][phase] = status
        return root
