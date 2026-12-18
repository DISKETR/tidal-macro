"""Ephemeral attestations for private regular-timeframe aggregation only."""

from collections import OrderedDict
from hashlib import blake2b
from math import isfinite
from struct import pack
from time import monotonic

MAX_REGULAR_PROOF_ROWS = 720
MAX_SOURCE_KEYS = 24
TTL_SECONDS = 7 * 24 * 60 * 60
_NUMERIC = ("open", "high", "low", "close", "volume")


class ReadBars(list):
    """Keep the old list contract; details describe this same raw read only."""
    def __init__(self, rows, conflicts, overflow=False):
        super().__init__(rows)
        self.conflicts = frozenset(conflicts)
        self.overflow = overflow


def fingerprint(bar):
    # SQLite stores legacy numeric cells as REAL. Use that same numeric
    # representation to compare to its exact current observable tuple.
    try:
        vals = tuple(float(bar[x]) for x in _NUMERIC)
        if all(isfinite(v) for v in vals):
            return blake2b(pack(">5d", *vals), digest_size=16).digest()
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
    return None


class RegularReadEvidence:
    """Bounded read proof. No guards here change the persisted market rows."""
    def __init__(self, now=monotonic):
        self.now = now
        self.keys = OrderedDict()

    def get(self, key, now):
        source = self.keys.get(key)
        if source is not None and now >= source[1] + TTL_SECONDS:
            # Keep a bounded high-watermark while this source key exists;
            # old rows do not regain their expired proof.
            self.keys[key] = source = (source[0], now, OrderedDict())
        return source

    def remember(self, key, stamp, bars):
        now = self.now()
        source = self.get(key, now)
        previous, rows = (source[0], source[2]) if source is not None else (None, OrderedDict())
        if (
            previous is not None and stamp <= previous
            or not isinstance(bars, ReadBars)
            or bars.overflow
            or len(bars) > MAX_REGULAR_PROOF_ROWS
        ):
            # A non-increasing read can still win on equal timestamps in the
            # legacy store. Never leave old proof attached to such rows.
            rows.clear()
        else:
            for bar in bars:
                t = bar["time"]
                conflict = t in bars.conflicts
                digest = None if conflict else fingerprint(bar)
                rows[t] = (stamp, now, digest, conflict)
                rows.move_to_end(t)
            while len(rows) > MAX_REGULAR_PROOF_ROWS:
                rows.popitem(last=False)
        self.keys[key] = (max(stamp, previous or stamp), now, rows)
        self.keys.move_to_end(key)
        while len(self.keys) > MAX_SOURCE_KEYS:
            self.keys.popitem(last=False)

    def project(self, key, as_of, through, bars):
        if len(bars) > MAX_REGULAR_PROOF_ROWS:
            return None
        now = self.now()
        source = self.get(key, now)
        if source is None:
            return None  # startup/eviction is not proof on an older cache
        verified, conflicting = [], []
        for bar in bars:  # canonical SQLite order and exactly the returned window
            t, observed = bar["time"], bar.get("_request_started_at")
            evidence = source[2].get(t)
            if not evidence or observed != evidence[0] or observed > as_of or t >= through:
                continue
            _, seen_at, digest, conflict = evidence
            if now >= seen_at + TTL_SECONDS:
                continue
            if conflict:
                conflicting.append(t)
            elif digest is not None and fingerprint(bar) == digest:
                verified.append(t)
        return {"asOf": as_of, "verifiedTimes": verified, "conflictingTimes": conflicting}
