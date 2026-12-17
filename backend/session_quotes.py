"""Optional same-feed IEX session views, not an expansion to consolidated US coverage."""

import datetime as dt
import math
from .market import NY, instant, iso, number, observation_fault
from .history_service import plan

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
        with store.tx():
            self.s.db.execute(SCHEMA)
            self.s.db.execute("INSERT OR IGNORE INTO schema_migrations VALUES(3)")

    def read(self, s, day, phase):
        key = (s, str(day), phase, *SOURCE)
        row = self.s.db.execute(
            """
            SELECT event_at,price FROM iex_session_quotes
            WHERE symbol=? AND trading_day=? AND phase=? AND source=? AND feed=? AND currency=?
        """,
            key,
        ).fetchone()
        saved = (row["event_at"], row["price"]) if row else None
        current = self.pending.get(key)
        return max(v for v in (saved, current) if v) if (saved or current) else None

    def record(self, q, now):
        observed = instant(q.get("eventTime"))
        if observation_fault(observed, now) or q.get("isMock") is not False:
            return
        if (
            tuple(q.get(k) for k in ("source", "feed", "currency")) != SOURCE
            or q.get("venueCode") != "V"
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
        old = self.pending.get(k)
        if not old or old[0] < stamp:
            self.pending[k] = (stamp, price)
        if len(self.pending) >= 180:
            self.flush()

    def flush(self):
        if not self.pending:
            return
        with self.s.tx():
            self.s.db.executemany(
                """INSERT INTO iex_session_quotes VALUES(?,?,?,?,?,?,?,?)
                ON CONFLICT DO UPDATE SET event_at=excluded.event_at,price=excluded.price
                WHERE iex_session_quotes.event_at < excluded.event_at""",
                ((*k, *v) for k, v in self.pending.items()),
            )
        self.pending.clear()

    def _latest_valid(self, s, day, phase, now, cal):
        v = self.read(s, day, phase)
        if not v:
            return None
        t = instant(v[0])
        return (
            v
            if not observation_fault(t, now)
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
            status = "no_observed_iex_trade"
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
