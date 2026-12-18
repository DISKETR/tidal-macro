"""V2, additive private storage for bars and recorded provider-request coverage."""

import json

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS market_bars(
symbol TEXT, source TEXT, feed TEXT, timeframe TEXT, adjustment TEXT, session_filter TEXT,
start_at TEXT, o REAL,h REAL,l REAL,c REAL,v REAL, observed_at TEXT,
PRIMARY KEY(symbol,source,feed,timeframe,adjustment,session_filter,start_at))""",
    """CREATE TABLE IF NOT EXISTS history_coverage(
symbol TEXT, source TEXT, feed TEXT, timeframe TEXT, adjustment TEXT, session_filter TEXT,
window_key TEXT, start_at TEXT, end_at TEXT, refreshed_at TEXT, reconciled INTEGER NOT NULL,
PRIMARY KEY(symbol,source,feed,timeframe,adjustment,session_filter,window_key))""",
    """CREATE TABLE IF NOT EXISTS history_sync_state(
symbol TEXT, source TEXT, feed TEXT, timeframe TEXT, adjustment TEXT, session_filter TEXT,
window_key TEXT, attempted_at TEXT, error TEXT,
PRIMARY KEY(symbol,source,feed,timeframe,adjustment,session_filter,window_key))""",
    """CREATE TABLE IF NOT EXISTS history_trade_review(
        symbol TEXT NOT NULL, trading_day TEXT NOT NULL, reference TEXT NOT NULL,
        notice_at TEXT NOT NULL, minute_at TEXT, rejected_price REAL,
        PRIMARY KEY(symbol,trading_day,reference))""",
    """CREATE TABLE IF NOT EXISTS history_calendar(covered_date TEXT PRIMARY KEY, data TEXT NOT NULL)""",
)


class HistoryStore:
    def __init__(self, db):
        self.store = db
        self.db = db.db
        with db.tx():
            for stmt in SCHEMA:
                self.db.execute(stmt)
            self.db.execute("INSERT OR IGNORE INTO schema_migrations VALUES(2)")

    def coverage(self, w):
        row = self.db.execute(
            """SELECT start_at,end_at,refreshed_at,reconciled FROM history_coverage
             WHERE symbol=? AND source=? AND feed=? AND timeframe=? AND adjustment=? AND session_filter=? AND window_key=?""",
            (*w.key, w.window_key),
        ).fetchone()
        return dict(row) if row else None

    def latest(self, key):
        row = self.db.execute(
            """SELECT window_key,start_at,end_at,refreshed_at,reconciled FROM history_coverage
             WHERE symbol=? AND source=? AND feed=? AND timeframe=? AND adjustment=? AND session_filter=?
             ORDER BY end_at DESC, refreshed_at DESC LIMIT 1""",
            key,
        ).fetchone()
        return dict(row) if row else None

    def observe(self, w, read_at, bars, full_correction=False):
        # All pages were accepted before entering this transaction.
        # A slower request cannot regress coverage or replace data observed later.
        with self.store.tx():
            existing = self.coverage(w)
            if existing and existing["refreshed_at"] > read_at:
                return
            if full_correction:
                # A corrected full regular session may remove busted prints. A
                # partial response never enters observe. No deletion at all when empty.
                returned = {b["time"] for b in bars}
                old = self.db.execute(
                    """SELECT start_at FROM market_bars WHERE symbol=? AND source=? AND feed=?
                    AND timeframe=? AND adjustment=? AND session_filter=? AND start_at>=? AND start_at<?
                    AND observed_at<=?""",
                    (*w.key, w.start, w.end, read_at),
                ).fetchall()
                self.db.executemany(
                    """DELETE FROM market_bars WHERE symbol=? AND source=? AND feed=?
                    AND timeframe=? AND adjustment=? AND session_filter=? AND start_at=?""",
                    [
                        (*w.key, row[0])
                        for row in old
                        if returned and row[0] not in returned
                    ],
                )
            self.db.executemany(
                """
              INSERT INTO market_bars VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
              ON CONFLICT DO UPDATE SET o=excluded.o,h=excluded.h,l=excluded.l,c=excluded.c,v=excluded.v,observed_at=excluded.observed_at
              WHERE excluded.observed_at>=market_bars.observed_at
            """,
                (
                    (
                        *w.key,
                        b["time"],
                        b["open"],
                        b["high"],
                        b["low"],
                        b["close"],
                        b["volume"],
                        read_at,
                    )
                    for b in bars
                ),
            )
            start = min(w.start, existing["start_at"]) if existing else w.start
            end = max(w.end, existing["end_at"]) if existing else w.end
            complete = bool(full_correction or (existing and existing["reconciled"]))
            self.db.execute(
                """INSERT OR REPLACE INTO history_coverage VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (*w.key, w.window_key, start, end, read_at, int(complete)),
            )
            self.db.execute(
                "INSERT OR REPLACE INTO history_sync_state VALUES(?,?,?,?,?,?,?,?,?)",
                (*w.key, w.window_key, read_at, None),
            )

    def fail(self, w, at, kind):
        self.db.execute(
            """INSERT INTO history_sync_state VALUES(?,?,?,?,?,?,?,?,?)
          ON CONFLICT DO UPDATE SET attempted_at=excluded.attempted_at,error=excluded.error
          WHERE excluded.attempted_at>=history_sync_state.attempted_at""",
            (*w.key, w.window_key, at, kind),
        )

    def status(self, w):
        row = self.db.execute(
            """SELECT attempted_at,error FROM history_sync_state WHERE symbol=? AND source=? AND feed=? AND timeframe=?
               AND adjustment=? AND session_filter=? AND window_key=?""",
            (*w.key, w.window_key),
        ).fetchone()
        return dict(row) if row else None

    def bars(self, key, start, end, *, include_observation=False):
        observation = ", observed_at AS _request_started_at" if include_observation else ""
        rows = self.db.execute(
            f"""
            SELECT start_at AS time,o AS open,h AS high,l AS low,c AS close,v AS volume{observation} FROM market_bars
            WHERE symbol=? AND source=? AND feed=? AND timeframe=? AND adjustment=? AND session_filter=?
            AND start_at>=? AND start_at<? ORDER BY start_at
        """,
            (*key, start, end),
        )
        return [dict(row) for row in rows]

    def last_bar(self, w):
        row = self.db.execute(
            """SELECT start_at AS time,o AS open,h AS high,l AS low,c AS close FROM market_bars
            WHERE symbol=? AND source=? AND feed=? AND timeframe=? AND adjustment=? AND session_filter=?
            AND start_at>=? AND start_at<? ORDER BY start_at DESC LIMIT 1""",
            (*w.key, w.start, w.end),
        ).fetchone()
        return dict(row) if row else None

    def review(self, s, day, reference, received, minute, price):
        with self.store.join_tx():
            wrote = self.db.execute(
                """INSERT INTO history_trade_review VALUES(?,?,?,?,?,?)
                ON CONFLICT DO UPDATE SET notice_at=excluded.notice_at,minute_at=excluded.minute_at,
                rejected_price=excluded.rejected_price
                WHERE (history_trade_review.minute_at IS NULL OR history_trade_review.rejected_price IS NULL)
                AND excluded.minute_at IS NOT NULL AND excluded.rejected_price IS NOT NULL
                AND excluded.notice_at>=history_trade_review.notice_at""",
                (s, day, reference, received, minute, price),
            ).rowcount
            if wrote:
                self.db.execute(
                    "UPDATE history_coverage SET reconciled=0 WHERE symbol=? AND window_key=?",
                    (s, "1D:" + day),
                )
        return bool(wrote)

    def pending(self, s, start, end):
        return [
            dict(row)
            for row in self.db.execute(
                """
            SELECT trading_day,notice_at,minute_at,rejected_price FROM history_trade_review
            WHERE symbol=? AND trading_day>=? AND trading_day<=? ORDER BY trading_day,notice_at
        """,
                (s, start, end),
            )
        ]

    def calendar(self):
        row = self.db.execute(
            "SELECT covered_date,data FROM history_calendar ORDER BY covered_date DESC LIMIT 1"
        ).fetchone()
        return (row[0], json.loads(row[1])) if row else (None, [])

    def save_calendar(self, date, items):
        with self.store.tx():
            self.db.execute(
                "INSERT OR REPLACE INTO history_calendar VALUES(?,?)",
                (date, json.dumps(items)),
            )
            self.db.execute(
                "DELETE FROM history_calendar WHERE covered_date<?", (date,)
            )
