"""Private history calendar projection, using real ASGI, SQLite, and mock-only provider transport."""

import datetime as dt
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

import httpx

from backend.config import Settings
from backend.history_service import plan, regular_calendar_window
from backend.history_read_evidence import (
    MAX_REGULAR_PROOF_ROWS, MAX_SOURCE_KEYS, TTL_SECONDS, ReadBars, RegularReadEvidence,
)
from backend.main import create_app
from backend.market import instant, iso, sessions, strict_regular_calendar
from backend.providers import Providers

FRIDAY = "2026-11-27"
FRIDAY_WINDOW = ("2026-11-27T14:30:00Z", "2026-11-27T18:00:00Z")
SAMPLE = [
    {"date": "2026-11-30", "open": "09:30", "close": "16:00"},
    {"date": "2026-11-24", "open": "09:30", "close": "16:00"},
    {"date": FRIDAY, "open": "09:30", "close": "13:00"},
    {"date": "2026-11-25", "open": "09:30", "close": "16:00"},
]
DST_SAMPLE = [
    {"date": "2026-03-10", "open": "09:30", "close": "16:00"},
    {"date": "2026-03-09", "open": "09:30", "close": "16:00"},
    {"date": "2026-03-06", "open": "09:30", "close": "16:00"},
    {"date": "2026-03-02", "open": "09:30", "close": "16:00"},
    {"date": "2026-03-03", "open": "09:30", "close": "16:00"},
]


def stamp(s):
    return iso(instant(s))


def session_record(day, opens, closes):
    return {"tradingDate": day, "opensAt": stamp(opens), "closesAt": stamp(closes)}


def provider_bar(t, v=5):
    return {"t": t, "o": 100, "h": 102, "l": 99, "c": 101, "v": v}


class HistoryRegularCalendarTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="history-regular-calendar-")
        self.settings = Settings(Path(self.temp.name) / "isolated-watchlist.db")
        self.now = instant("2026-11-27T17:59:30.000001Z")
        self.calendar_rows = SAMPLE
        self.calendar_status = 200
        self.bars_status = 200
        self.calls = []
        self.move_clock_after_bars = None
        self.mock_pages = None
        self.fixture_bars = [
            provider_bar("2026-11-27T14:29:00Z", 1000),
            provider_bar("2026-11-27T14:30:00Z", 0),
            provider_bar("2026-11-27T15:00:00Z", 21),
            provider_bar("2026-11-27T17:59:00Z", 42),
            provider_bar("2026-11-27T18:00:00Z", 1000),
        ]
        await self.open_app()

    async def open_app(self):
        # Placeholder strings exercise the real parser/request path. The
        # guarded mock transport is the only provider transport; no network.
        mock_value = "mock-test-only"
        fake_cfg = replace(self.settings, key=mock_value, secret=mock_value)
        self.provider = Providers(fake_cfg, transport=httpx.MockTransport(self.receive_mock))
        self.app = create_app(self.settings, self.provider)
        self.lifespan = self.app.router.lifespan_context(self.app)
        await self.lifespan.__aenter__()
        self.app.state.history.now = lambda: self.now
        self.http = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app, client=("127.0.0.1", 12345)),
            base_url=self.settings.origin,
        )

    async def close_app(self):
        await self.http.aclose()
        await self.lifespan.__aexit__(None, None, None)

    async def asyncTearDown(self):
        await self.close_app()
        self.temp.cleanup()

    async def receive_mock(self, request):
        key = (request.method, request.url.host, request.url.path)
        params = dict(request.url.params)
        self.calls.append((key, params))
        if key == ("GET", "paper-api.alpaca.markets", "/v2/calendar"):
            if self.calendar_status != 200:
                return httpx.Response(self.calendar_status)
            return httpx.Response(200, json=self.calendar_rows)
        if key == ("GET", "data.alpaca.markets", "/v2/stocks/bars"):
            if self.move_clock_after_bars is not None:
                self.now = self.move_clock_after_bars
                self.move_clock_after_bars = None
            if self.bars_status != 200:
                return httpx.Response(self.bars_status)
            if self.mock_pages is not None:
                bars, following = self.mock_pages[params.get("page_token")]
                return httpx.Response(200, json={"bars": {"TSLA": bars}, "next_page_token": following})
            return httpx.Response(200, json={"bars": {"TSLA": self.fixture_bars}})
        self.fail("unexpected mock-provider method or destination")

    async def bars(self, range="1D"):
        response = await self.http.get("/api/v1/stocks/TSLA/bars", params={"range": range})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("private, no-store", response.headers.get_list("cache-control"))
        return response.json()

    def assert_paths(self, *paths):
        self.assertEqual([x[0][2] for x in self.calls], list(paths))

    def assert_calendar(self, payload, *schedule):
        self.assertEqual(payload["regularCalendar"], {"timeZone": "America/New_York", "sessions": list(schedule)})

    async def test_partial_early_close_keeps_actual_end_sparse_rows_and_query_unchanged(self):
        h = await self.bars()
        self.assert_calendar(h, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assertEqual(h["requestedStart"], stamp(FRIDAY_WINDOW[0]))
        self.assertEqual(h["requestedEnd"], iso(self.now))
        self.assertLess(h["requestedEnd"], h["regularCalendar"]["sessions"][0]["closesAt"])
        self.assertEqual([b["volume"] for b in h["bars"]], [0, 21, 42])
        self.assertTrue(h["sparse"])
        self.assertFalse(h["postCloseReconciled"])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")
        self.assertEqual(self.calls[0][1], {"start": "2026-11-06", "end": "2026-11-28"})
        self.assertEqual(self.calls[1][1], {
            "symbols": "TSLA", "timeframe": "1Min", "feed": "iex", "adjustment": "raw",
            "start": stamp(FRIDAY_WINDOW[0]), "end": iso(self.now), "limit": "1000", "sort": "asc",
        })
        self.now = instant("2026-11-27T18:21:00Z")
        closed = await self.bars()
        self.assert_calendar(closed, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assertEqual(closed["requestedEnd"], stamp(FRIDAY_WINDOW[1]))
        self.assertTrue(closed["postCloseReconciled"])
        self.assertEqual([b["volume"] for b in closed["bars"]], [0, 21, 42])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/stocks/bars")

    async def test_week_half_open_members_filter_outside_holiday_and_dst_round_trip(self):
        self.calendar_rows = DST_SAMPLE
        self.now = instant("2026-03-09T14:00:00Z")
        self.fixture_bars = [
            provider_bar("2026-03-06T14:29:00Z", 900),
            provider_bar("2026-03-06T14:30:00Z", 4),
            provider_bar("2026-03-06T20:55:00Z", 6),
            provider_bar("2026-03-06T21:00:00Z", 900),
            provider_bar("2026-03-07T15:00:00Z", 900),
            provider_bar("2026-03-09T13:30:00Z", 7),
            provider_bar("2026-03-09T13:55:00Z", 8),
            provider_bar("2026-03-09T14:00:00Z", 900),
        ]
        h = await self.bars("1W")
        self.assertEqual(h["timeframe"], "5Min")
        self.assertEqual(h["requestedStart"], stamp("2026-03-03T05:00:00Z"))
        self.assertEqual(h["requestedEnd"], stamp("2026-03-09T14:00:00Z"))
        self.assert_calendar(h,
            session_record("2026-03-03", "2026-03-03T14:30:00Z", "2026-03-03T21:00:00Z"),
            session_record("2026-03-06", "2026-03-06T14:30:00Z", "2026-03-06T21:00:00Z"),
            session_record("2026-03-09", "2026-03-09T13:30:00Z", "2026-03-09T20:00:00Z"))
        self.assertEqual([b["volume"] for b in h["bars"]], [4, 6, 7, 8])
        self.assertTrue(h["sparse"])
        self.assertFalse(h["postCloseReconciled"])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")
        self.assertEqual(self.calls[1][1]["timeframe"], "5Min")

    async def test_weekend_points_to_prior_session_never_future_fabricated_sessions(self):
        self.now = instant("2026-11-28T20:00:00Z")
        h = await self.bars()
        self.assertEqual(h["tradingDate"], FRIDAY)
        self.assert_calendar(h, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")
        self.assertTrue(h["postCloseReconciled"])
        self.assertNotIn("2026-11-28", [s["tradingDate"] for s in h["regularCalendar"]["sessions"]])
        # A calendar containing only future dates has no session scoped to
        # this request; strong control on a never-cached symbol.
        self.calendar_rows = [{"date": "2026-11-30", "open": "09:30", "close": "16:00"}]
        self.now = instant("2026-11-29T20:00:00Z")
        x = await self.http.get("/api/v1/stocks/NVDA/bars")
        self.assertEqual(x.status_code, 503)
        self.assertEqual(x.json(), {"error": "calendar_unavailable"})
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/calendar")

    async def test_calendar_age_and_same_day_sqlite_fallback_no_new_path(self):
        self.now = instant("2026-11-27T18:21:00Z")
        first = await self.bars()
        self.assert_calendar(first, session_record(FRIDAY, *FRIDAY_WINDOW))
        await self.close_app()
        self.calendar_status = 503
        await self.open_app()
        same = await self.bars()
        self.assertNotIn("regularCalendar", same)
        self.assertNotIn("regularCalendar", await self.bars())
        self.assertEqual(same["asOf"], first["asOf"])
        self.assertEqual(same["bars"], first["bars"])
        self.now = instant("2026-11-30T16:00:00Z")
        stale = await self.bars()
        self.assertNotIn("regularCalendar", stale)
        self.assertEqual(stale["coverageStatus"], "stale_calendar")
        self.assertTrue(stale["isPartial"])
        self.assertEqual(stale["tradingDate"], FRIDAY)
        self.assertEqual(stale["bars"], first["bars"])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/calendar", "/v2/calendar")

    async def test_lossy_persisted_fallback_cannot_relabel_unknown_seconds_as_exact(self):
        self.now = instant("2026-11-27T17:59:30Z")
        self.calendar_rows = [{"date": FRIDAY, "open": "09:30", "close": "13:00:17"}]
        before_restart = await self.bars()
        self.assertNotIn("regularCalendar", before_restart)
        self.assertEqual(self.app.state.history.old_rows[0]["close"], "13:00")
        await self.close_app()
        self.calendar_status = 503
        await self.open_app()
        for _ in range(2):
            after_restart = await self.bars()
            self.assertNotIn("regularCalendar", after_restart)
            self.assertEqual(after_restart["bars"], before_restart["bars"])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/calendar")

    async def test_request_crossing_new_york_midnight_does_not_confirm_old_calendar(self):
        self.now = instant("2026-11-28T04:59:59Z")
        self.move_clock_after_bars = instant("2026-11-28T05:00:01Z")
        late = await self.bars()
        self.assertNotIn("regularCalendar", late)
        self.assertEqual(late["coverageStatus"], "provider")
        self.assertEqual(late["tradingDate"], FRIDAY)
        self.assertTrue(late["postCloseReconciled"])
        self.assertEqual(len(late["bars"]), 3)
        normal = await self.bars()
        self.assert_calendar(normal, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assertEqual(normal["asOf"], late["asOf"])
        self.assertEqual(normal["bars"], late["bars"])
        self.assertEqual(normal["coverageStatus"], "cached")
        self.assertNotIn("regularBarEvidence", late)
        self.assertEqual(normal["regularBarEvidence"]["verifiedTimes"], [])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/calendar")

    async def test_same_revision_and_late_older_write_cannot_change_cache_identity(self):
        first = await self.bars()
        self.now += dt.timedelta(seconds=10)
        hist = self.app.state.history
        w = plan("TSLA", "1D", self.now, self.provider.cal)
        self.assertEqual(w.key, ("TSLA", "alpaca", "iex", "1Min", "raw", "regular"))
        self.assertEqual(w.window_key, "1D:" + FRIDAY)
        old = iso(instant(first["asOf"]) - dt.timedelta(microseconds=1))
        hist.db.observe(w, old, [{**first["bars"][0], "close": 999, "volume": 900}], True)
        cached = await self.bars()
        self.assertEqual(cached["bars"], first["bars"])
        self.assertEqual(cached["asOf"], first["asOf"])
        self.assertEqual(cached["fetchedThrough"], first["fetchedThrough"])
        self.assertEqual(cached["regularCalendar"], first["regularCalendar"])
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")
        # Withholding after a notice retains original pending/sparse semantics;
        # do not attach a calendar to make that stream look ready again.
        hist.record_trade_review("TSLA", FRIDAY, "synthetic-notice", self.now)
        masked = await self.bars()
        self.assertEqual(masked["coverageStatus"], "withheld")
        self.assertTrue(masked["historyIntegrityPending"])
        self.assertNotIn("regularCalendar", masked)
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")

    async def test_private_origin_and_daily_no_calendar_remain_unchanged(self):
        h = await self.http.get("/api/v1/stocks/TSLA/bars", headers={"Origin": "https://deny.test"})
        self.assertEqual(h.status_code, 403)
        self.assertEqual(self.calls, [])
        daily = await self.bars("1M")
        self.assertEqual(daily["sessionFilter"], "provider_bar")
        self.assertEqual(daily["timeframe"], "1Day")
        self.assertNotIn("regularCalendar", daily)
        self.assert_paths("/v2/stocks/bars")

    async def test_empty_invalid_calendar_and_failed_refresh_no_projection(self):
        self.calendar_rows = [
            {"date": "2026-11-27", "open": "unknown", "close": "13:00"},
            {"date": "2026-11-28", "open": "11:00", "close": "09:00"},
        ]
        x = await self.http.get("/api/v1/stocks/TSLA/bars")
        self.assertEqual(x.status_code, 503)
        self.assertEqual(x.json(), {"error": "invalid_calendar"})
        self.assert_paths("/v2/calendar")
        self.calendar_rows = SAMPLE
        good = await self.bars()
        self.assert_calendar(good, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.bars_status = 503
        self.now = instant("2026-11-27T18:22:00Z")
        bad = await self.bars()
        self.assertNotIn("regularCalendar", bad)
        self.assertEqual(bad["coverageStatus"], "cached_on_error")
        self.assert_paths("/v2/calendar", "/v2/calendar", "/v2/stocks/bars", "/v2/stocks/bars")

    async def test_projector_rejects_unknown_malformed_or_mismatched_bounds(self):
        cal = sessions(SAMPLE)
        w = plan("TSLA", "1D", self.now, cal)
        day = dt.date.fromisoformat(FRIDAY)
        proof = strict_regular_calendar(SAMPLE)
        self.assertIsNone(regular_calendar_window(w, None, proof))
        self.assertIsNone(regular_calendar_window(w, {}, proof))
        self.assertIsNone(regular_calendar_window(w, cal, None))
        self.assertIsNone(regular_calendar_window(replace(w, trading_day="2026-11-30"), cal, proof))
        self.assertIsNone(regular_calendar_window(replace(w, feed="sip"), cal, proof))
        self.assertIsNone(regular_calendar_window(replace(w, start=w.end), cal, proof))
        for bad in [
            {day:(cal[day][0].replace(tzinfo=None), cal[day][1])},
            {day:(cal[day][0], cal[day][1].replace(second=1))},
            {day:(cal[day][0], cal[day][0])},
        ]:
            self.assertIsNone(regular_calendar_window(w, bad, proof))

    async def test_calendar_conflict_never_certifies_either_raw_order_while_legacy_stays_last_wins(self):
        self.now = instant("2026-11-27T22:00:00Z")
        early = {"date": FRIDAY, "open": "09:30", "close": "13:00"}
        late = {"date": FRIDAY, "open": "09:30", "close": "16:00"}
        self.calendar_rows = [early, late]
        h = await self.bars()
        self.assertNotIn("regularCalendar", h)
        self.assertEqual(h["requestedEnd"], stamp("2026-11-27T21:00:00Z"))
        self.assertEqual(h["bars"][-1]["volume"], 1000)
        # Reset the test fixture's cache for the other same-day raw order.
        await self.close_app()
        self.settings = replace(self.settings, database=Path(self.temp.name) / "opposite-order.db")
        await self.open_app()
        self.calendar_rows = [late, early]
        q = await self.bars()
        self.assertNotIn("regularCalendar", q)
        self.assertEqual(q["requestedEnd"], stamp(FRIDAY_WINDOW[1]))
        self.assertEqual(q["bars"][-1]["volume"], 42)

    async def test_identical_duplicate_calendar_with_correct_explicit_offset_is_certified(self):
        self.calendar_rows = [
            {"date": FRIDAY, "open": "09:30-05:00", "close": "13:00-05:00"},
            {"date": FRIDAY, "open": "09:30", "close": "13:00"},
        ]
        h = await self.bars()
        self.assert_calendar(h, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assert_paths("/v2/calendar", "/v2/stocks/bars")

    async def test_invalid_duplicate_calendar_blocks_only_a_window_that_touches_that_date(self):
        self.calendar_rows = [*SAMPLE, {"date": "2026-11-25", "open": "09:30", "close": "13:00+00:00"}]
        one = await self.bars()
        self.assert_calendar(one, session_record(FRIDAY, *FRIDAY_WINDOW))
        week = await self.bars("1W")
        self.assertNotIn("regularCalendar", week)
        self.assertEqual(week["coverageStatus"], "provider")
        self.assert_paths("/v2/calendar", "/v2/stocks/bars", "/v2/stocks/bars")

    def test_strict_minute_calendar_rejects_wrong_offsets_and_same_date_malformed_rows(self):
        # These duplicates pass through legacy sessions() or overwrite a valid
        # row; they may not create a new attestation.
        early = {"date": FRIDAY, "open": "09:30", "close": "13:00"}
        day = dt.date.fromisoformat(FRIDAY)
        for q in [
            {"open": "09:30+00:00", "close": "13:00+00:00"},
            {"open": "09:30-05:00", "close": "13:00-04:00"},
            {"close": "garbage"},
            {"close": "13:00:01"},
        ]:
            _, bad = strict_regular_calendar([early, {**early, **q}])
            self.assertEqual(bad, {day})
        self.assertIsNone(strict_regular_calendar([early, {"date": "bad"}]))
        self.assertIsNone(strict_regular_calendar([early] * 129))

    async def test_conflicting_cross_page_bars_do_not_rewrite_legacy_or_certify_either_winner(self):
        self.now = instant("2026-11-27T22:00:00Z")
        early, touch, later = [f"2026-11-27T14:{i}:00Z" for i in ("30", "31", "32")]
        one, two = provider_bar(touch, 10), {**provider_bar(touch, 9000), "h": 8000}
        for index,(first, second) in enumerate([(one,two),(two,one)]):
            if index:
                await self.close_app()
                self.settings = replace(self.settings, database=Path(self.temp.name)/"other-bar-order.db")
                await self.open_app()
            self.mock_pages = {None:([provider_bar(early,1),first],"a-page"),"a-page":([second,provider_bar(later,2)],None)}
            h = await self.bars()
            self.assertTrue(h["postCloseReconciled"])
            self.assertEqual(h["bars"][1]["volume"], second["v"])
            self.assertEqual(h["bars"][1]["high"], second["h"])
            self.assertEqual(h["regularBarEvidence"], {"asOf":h["asOf"],
                "verifiedTimes":[stamp(early),stamp(later)],"conflictingTimes":[stamp(touch)]})
            self.assertNotIn("_request_started_at", h["bars"][1])
            self.assertEqual(self.calls[-1][1]["page_token"], "a-page")
        self.assert_paths(*(["/v2/calendar","/v2/stocks/bars","/v2/stocks/bars"] * 2))

    async def test_identical_read_duplicates_and_known_conflict_newer_repair(self):
        a,b,c = [f"2026-11-27T14:{i}:00Z" for i in ("30","31","32")]
        self.now = instant("2026-11-27T14:33:20Z")
        self.fixture_bars = [provider_bar(a,1),provider_bar(b,2),provider_bar(b,2),provider_bar(c,3),provider_bar(c,999)]
        first = await self.bars()
        proof = first["regularBarEvidence"]
        self.assertEqual(proof["verifiedTimes"], [stamp(a),stamp(b)])
        self.assertEqual(proof["conflictingTimes"], [stamp(c)])
        self.now = instant("2026-11-27T14:34:25Z")
        self.fixture_bars = [provider_bar(c,4)]
        second = await self.bars()
        self.assertGreater(second["asOf"], first["asOf"])
        self.assertEqual(second["regularBarEvidence"]["verifiedTimes"], [stamp(a),stamp(b),stamp(c)])
        self.assertEqual(second["regularBarEvidence"]["conflictingTimes"], [])
        self.assertEqual([b["volume"] for b in second["bars"]], [1,2,4])
        self.assertEqual(self.calls[-1][1]["start"], stamp("2026-11-27T14:31:20Z"))
        self.assert_paths("/v2/calendar","/v2/stocks/bars","/v2/stocks/bars")

    async def test_legacy_reconciled_cache_keeps_raw_after_restart_but_not_minute_proof(self):
        self.now = instant("2026-11-27T22:00:00Z")
        first = await self.bars()
        self.assertEqual(len(first["regularBarEvidence"]["verifiedTimes"]),3)
        await self.close_app()
        await self.open_app()
        cold = await self.bars()
        self.assert_calendar(cold, session_record(FRIDAY, *FRIDAY_WINDOW))
        self.assertNotIn("regularBarEvidence", cold)
        self.assertEqual(cold["bars"],first["bars"])
        self.assertEqual(cold["asOf"],first["asOf"])
        self.assertTrue(cold["postCloseReconciled"])  # legacy meaning continues
        self.assert_paths("/v2/calendar","/v2/stocks/bars","/v2/calendar")

    async def test_existing_sqlite_row_must_match_same_observation_fingerprint(self):
        h = await self.bars()
        date = instant(h["asOf"])
        w = plan("TSLA","1D",date,self.provider.cal)
        self.assertEqual(h["regularBarEvidence"]["verifiedTimes"][0], h["bars"][0]["time"])
        # Emulate a legacy SQLite overwrite under an equal accepted stamp.
        # Do not use the proof helper to make the comparison succeed.
        changed = {**h["bars"][0],"high":500,"close":400}
        self.app.state.history.db.observe(w,h["asOf"],[changed])
        again = await self.bars()
        self.assertEqual(again["bars"][0]["close"],400)
        self.assertNotIn(changed["time"],again["regularBarEvidence"]["verifiedTimes"])
        self.assertEqual(again["regularBarEvidence"]["conflictingTimes"],[])
        self.assert_paths("/v2/calendar","/v2/stocks/bars")

    async def test_foreground_rebuilds_lost_proof_after_restart_even_on_reconciled_cache(self):
        first = await self.bars()
        for later in ("2026-11-27T17:59:37Z", "2026-11-27T18:30:01Z", "2026-11-27T18:32:21Z"):
            await self.close_app()
            await self.open_app()
            self.now = instant(later)
            before = len(self.calls)
            fresh = await self.bars()
            self.assertGreater(fresh["asOf"], first["asOf"])
            self.assertEqual(fresh["regularBarEvidence"]["verifiedTimes"],
                             [row["time"] for row in fresh["bars"]])
            self.assertEqual(self.calls[-1][1]["start"], first["requestedStart"])
            self.assertEqual(len(self.calls), before + 2)
            self.now += dt.timedelta(seconds=2)
            again = await self.bars()
            self.assertEqual(again["regularBarEvidence"], fresh["regularBarEvidence"])
            self.assertEqual(len(self.calls), before + 2)
            first = fresh
        self.assertTrue(first["postCloseReconciled"])

    async def test_cold_provider_error_never_promotes_unverified_cache(self):
        original = await self.bars()
        await self.close_app()
        await self.open_app()
        self.now += dt.timedelta(seconds=4)
        self.bars_status = 503
        failed = await self.bars()
        self.assertNotIn("regularBarEvidence", failed)
        self.assertEqual(failed["bars"], original["bars"])
        self.assertEqual(failed["coverageStatus"], "cached_on_error")
        self.bars_status = 200
        self.now += dt.timedelta(seconds=5)
        await self.bars()
        self.assertEqual(len(self.calls), 4)
        self.now += dt.timedelta(seconds=61)
        restored = await self.bars()
        self.assertEqual(self.calls[-1][1]["start"], original["requestedStart"])
        self.assertEqual(len(restored["regularBarEvidence"]["verifiedTimes"]), 3)


class RegularReadEvidenceTest(unittest.TestCase):
    def test_expiry_evict_overflow_and_backwards_revisions_fail_closed(self):
        elapsed=0
        reading=RegularReadEvidence(now=lambda:elapsed)
        key=("NVDA","alpaca","iex","1Min","raw","regular")
        bar={"time":stamp("2026-11-27T14:30:00Z"),"open":1,"high":4,"low":1,"close":2,"volume":30}
        t=bar["time"]
        old=stamp("2026-11-27T14:40:00Z")
        newer=stamp("2026-11-27T14:41:00Z")
        newest=stamp("2026-11-27T14:42:00Z")

        def selected(at):
            return reading.project(key,at,at,[{**bar,"_request_started_at":at}])

        reading.remember(key,old,ReadBars([bar],()))
        self.assertEqual(selected(old)["verifiedTimes"],[t])
        reading.remember(key,old,ReadBars([bar],(t,)))  # equality cannot upgrade or keep old proof
        self.assertEqual(selected(old)["verifiedTimes"],[])
        reading.remember(key,newer,ReadBars([bar],(t,)))
        self.assertEqual(selected(newer)["conflictingTimes"],[t])
        reading.remember(key,old,ReadBars([bar],()))
        self.assertEqual(selected(newer)["verifiedTimes"],[])
        reading.remember(key,newer,ReadBars([bar],()))  # watermark still newest known
        self.assertEqual(selected(newer)["verifiedTimes"],[])
        reading.remember(key,newest,ReadBars([bar],()))
        self.assertEqual(selected(newest)["verifiedTimes"],[t])
        elapsed+=TTL_SECONDS
        self.assertEqual(selected(newest)["verifiedTimes"],[])
        self.assertIsNone(reading.project(key,newest,newest,[bar]*(MAX_REGULAR_PROOF_ROWS+1)))
        later=stamp("2026-11-27T14:43:00Z")
        reading.remember(key,later,ReadBars([bar],(),overflow=True))
        self.assertEqual(selected(later)["verifiedTimes"],[])
        for i in range(MAX_SOURCE_KEYS):
            reading.remember(("OTHER"+str(i),*key[1:]),newest,ReadBars([bar],()))
        self.assertIsNone(selected(newest))
