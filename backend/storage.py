"""Private, single-process SQLite store. Mutations use a single immediate transaction."""

import json
import os
import sqlite3
from contextlib import contextmanager, nullcontext
from pathlib import Path

from .market import iex_venue


class Conflict(Exception):
    def __init__(self, current):
        self.current = current


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if path.parent.stat().st_mode & 0o077 or path.is_symlink():
            raise ValueError("private_database_directory_required")
        fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.close(fd)
        if path.stat().st_mode & 0o077:
            raise ValueError("private_database_permissions_required")
        self.db = sqlite3.connect(
            path, isolation_level=None, check_same_thread=False, timeout=4
        )
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);
        INSERT OR IGNORE INTO schema_migrations VALUES(1);
        CREATE TABLE IF NOT EXISTS list_meta(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL);
        INSERT OR IGNORE INTO list_meta VALUES(1,0);
        CREATE TABLE IF NOT EXISTS watchlist(symbol TEXT PRIMARY KEY,position INTEGER UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS instruments(symbol TEXT PRIMARY KEY,name TEXT NOT NULL,exchange TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS quotes(symbol TEXT PRIMARY KEY,body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
        """)

    @contextmanager
    def tx(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.commit()
        except BaseException:
            if self.db.in_transaction:
                self.db.rollback()
            raise

    def join_tx(self):
        # A synchronous single-process writer can join its caller's transaction.
        # Only the outer writer commits or rolls back.
        return nullcontext() if self.db.in_transaction else self.tx()

    def watchlist(self):
        return {
            "version": self.db.execute(
                "SELECT version FROM list_meta WHERE id=1"
            ).fetchone()[0],
            "symbols": [
                r[0]
                for r in self.db.execute(
                    "SELECT symbol FROM watchlist ORDER BY position"
                )
            ],
        }

    def replace(self, version, symbols):
        with self.tx():
            old = self.watchlist()
            if old["version"] != version:
                raise Conflict(old)
            if symbols != old["symbols"]:
                self.db.execute("DELETE FROM watchlist")
                self.db.executemany(
                    "INSERT INTO watchlist VALUES(?,?)",
                    ((s, i) for i, s in enumerate(symbols)),
                )
                self.db.execute("UPDATE list_meta SET version=version+1 WHERE id=1")
            return self.watchlist()

    def get_meta(self, k):
        row = self.db.execute("SELECT value FROM meta WHERE key=?", (k,)).fetchone()
        return row[0] if row else None

    def save_assets(self, rows, now):
        if not rows:
            return
        with self.tx():
            self.db.execute("DELETE FROM instruments")
            self.db.executemany(
                "INSERT OR REPLACE INTO instruments VALUES(?,?,?)", rows
            )
            self.db.execute(
                "INSERT OR REPLACE INTO meta VALUES('assets_time',?)", (now,)
            )

    def search(self, q):
        # Match literal substrings, so '%' and '_' cannot expand the query.
        rows = self.db.execute(
            """SELECT symbol,name,exchange FROM instruments
            WHERE instr(symbol,upper(?)) OR instr(lower(name),lower(?))
            ORDER BY (symbol=upper(?)) DESC, (instr(symbol,upper(?))=1) DESC, symbol LIMIT 30""",
            (q, q, q, q),
        )
        return [dict(r, market="US") for r in rows]

    def identity(self, s):
        row = self.db.execute(
            "SELECT name,exchange FROM instruments WHERE symbol=?", (s,)
        ).fetchone()
        return dict(row) if row else {}

    def quote(self, s):
        r = self.db.execute("SELECT body FROM quotes WHERE symbol=?", (s,)).fetchone()
        row = json.loads(r[0]) if r else None
        return row if iex_venue(row) else None

    def write_quotes(self, rows):
        with self.join_tx():
            self.db.executemany(
                "INSERT OR REPLACE INTO quotes VALUES(?,?)",
                (
                    (q["symbol"], json.dumps(q, allow_nan=False))
                    for q in rows
                    if iex_venue(q)
                ),
            )

    def close(self):
        self.db.close()
