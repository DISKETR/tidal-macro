"""Isolated, credential-free tests of the resumable Mac IEX collector."""
import datetime as dt
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, call, patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/collect-stock-archive.py"
spec = importlib.util.spec_from_file_location("collect_stock_archive", SCRIPT)
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)
NOW = dt.datetime.fromisoformat("2026-12-19T06:00:00Z")
PRIVATE = "must-never-appear"


def dates():
    day = dt.date(2021, 1, 1)
    while day <= dt.date(2026, 12, 18):
        if day.weekday() < 5 and str(day) not in collector.weekly.CLOSED:
            short = str(day) in collector.weekly.SHORT
            yield dict(date=str(day), open="09:30", close="13:00" if short else "16:00",
                       session_open="0400", session_close="1700" if short else "2000",
                       settlement_date=str(day + dt.timedelta(days=1)))
        day += dt.timedelta(days=1)


CALENDAR = list(dates())
DAYS = {row["date"]: dt.time.fromisoformat(row["close"]) for row in CALENDAR}
FIRST = "1Day-2021-01-01.json"
LAST = "5Min-2026-12-01.json"


def bar(day, frame):
    time = dt.time() if frame == "1Day" else dt.time(9, 30)
    t = dt.datetime.combine(dt.date.fromisoformat(day), time, collector.feed.NY)
    return dict(t=collector.provider.utc(t), o=10, h=13.1, l=8, c=12.25, v=100, vw=11, n=3)


def source(kind, **params):
    if kind == "calendar":
        return CALENDAR
    rows = [bar(d, params["timeframe"]) for d in DAYS if params["start"][:10] <= d <= params["end"][:10]]
    return dict(bars={"TSLA": rows}, next_page_token=None)


class ArchiveCollector(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.folder = self.root / "raw"
        self.enterContext(patch.object(collector.provider, "client", side_effect=AssertionError("offline only")))
        self.enterContext(patch.object(collector, "now", return_value=NOW))
        self.clock = self.enterContext(patch.object(collector, "time"))
        self.clock.monotonic.return_value = 100

    def test_complete_collection_exporter_readback_and_idempotent_resume(self):
        def split(kind, **params):
            result = source(kind, **params)
            if kind == "bars" and params["start"] == "2026-12-01T00:00:00Z":
                if "page_token" not in params:
                    return dict(bars={"TSLA": result["bars"]["TSLA"][:5]}, next_page_token=PRIVATE)
                self.assertEqual(params["page_token"], PRIVATE)
                result["bars"]["TSLA"] = result["bars"]["TSLA"][5:]
            return result

        get = Mock(side_effect=split)
        report = collector.collect(self.folder, get)
        self.assertEqual(report, dict(files=68, collected=68, reused=0))
        self.assertEqual(get.call_count, 69)
        self.assertEqual(get.call_args_list[0], call("calendar", start="2021-01-01", end="2026-12-18"))
        self.assertEqual(len(collector.SYMBOLS), 29)
        self.assertEqual(len([x for x in collector.PERIODS if x.startswith("1Day-")]), 6)
        self.assertEqual(len([x for x in collector.PERIODS if x.startswith("5Min-")]), 61)
        exporter = collector.archive
        snapshot = exporter.snapshot(self.folder, {"days.json", *exporter.PERIODS})
        sessions = exporter.calendar(self.folder / "days.json")
        self.assertEqual((len(sessions), sessions["2026-11-27"]), (1498, 210))
        self.assertEqual(collector.PERIODS[LAST], ("5Min", "2026-12-01", "2026-12-18"))
        for request, (name, (frame, start, end)) in zip(get.call_args_list[1:], collector.PERIODS.items()):
            self.assertEqual(request, call("bars", symbols=",".join(collector.SYMBOLS), feed="iex", sort="asc",
                                            adjustment="raw", start=start+"T00:00:00Z", end=end+"T23:59:59Z",
                                            timeframe=frame, limit=9600))
            rows = list(exporter.bars(self.folder / name, sessions, {"TSLA": set()}, NOW))
            self.assertEqual(len(rows), len([d for d in DAYS if max(start, exporter.FIRST) <= d <= end]))
            self.assertNotIn(PRIVATE, (self.folder / name).read_text())
            self.assertEqual((self.folder / name).stat().st_mode & 0o777, 0o600)
        last = json.loads((self.folder / LAST).read_bytes())
        self.assertEqual(set(last["rows"]), set(collector.SYMBOLS))
        self.assertEqual(last["rows"]["TSLA"][-1], ["2026-12-18T14:30:00Z", 10, 13.1, 8, 12.25, 100])
        self.assertEqual(last["rows"]["SPCX"], [])
        self.assertEqual(collector.collect(self.folder), dict(files=68, collected=0, reused=68))
        self.assertEqual(exporter.snapshot(self.folder, snapshot.keys()), snapshot)

    def test_stop_on_denial_then_fill_only_missing_files(self):
        def denied(kind, **params):
            if kind == "bars" and params["timeframe"] == "5Min":
                raise collector.provider.Denied()
            return source(kind, **params)

        get = Mock(side_effect=denied)
        with self.assertRaises(collector.provider.Denied):
            collector.collect(self.folder, get)
        self.assertEqual(get.call_count, 8)
        self.assertEqual(len(list(self.folder.iterdir())), 7)
        previous = (self.folder / FIRST).stat()
        get = Mock(side_effect=source)
        self.assertEqual(collector.collect(self.folder, get), dict(files=68, collected=61, reused=7))
        self.assertTrue(all(req.kwargs["timeframe"] == "5Min" for req in get.call_args_list))
        self.assertTrue(os.path.samestat(previous, (self.folder / FIRST).stat()))

    def test_only_known_intraday_gap_requires_two_fresh_empty_responses_on_every_run(self):
        def missing(kind, **params):
            if kind == "bars" and params["start"].startswith("2025-03-10"):
                return dict(bars={}, next_page_token=None)
            result = source(kind, **params)
            if kind == "bars" and params["start"].startswith("2025-03-01"):
                rows = result["bars"]["TSLA"]
                rows[:] = [row for row in rows if not row["t"].startswith("2025-03-10")]
            return result

        get = Mock(side_effect=missing)
        self.assertEqual(collector.collect(self.folder, get),
                         dict(files=68, collected=68, reused=0, verifiedGap="2025-03-10"))
        self.assertEqual(get.call_count, 70)
        before = collector.archive.snapshot(self.folder, {"days.json", *collector.PERIODS})
        for verify_only in (True, False):
            get.reset_mock()
            result = collector.collect(self.folder, get, verify_only=verify_only)
            self.assertEqual(result, dict(files=68, collected=0, reused=68, verifiedGap="2025-03-10"))
            self.assertEqual(get.call_args_list, [call("bars", symbols=",".join(collector.SYMBOLS), feed="iex",
                             adjustment="raw", sort="asc", limit=9600, timeframe=frame,
                             start="2025-03-10T00:00:00Z", end="2025-03-10T23:59:59Z") for frame in ("5Min", "1Min")])
            self.assertEqual(before, collector.archive.snapshot(self.folder, before.keys()))

    def test_known_gap_cannot_accept_recovered_bars_incomplete_pages_or_faults(self):
        name = "5Min-2025-03-01.json"
        full = collector.period(source, name, DAYS)
        rows = full["rows"]["TSLA"]
        rows[:] = [r for r in rows if r[0][:10] != "2025-03-10"]
        empty = dict(bars={}, next_page_token=None)
        for bad in ({"bars": {}}, dict(bars=None, next_page_token=None), dict(empty, isCached=True),
                    dict(empty, next_page_token="pending"), dict(empty, error=PRIVATE),
                    dict(empty, bars={"TSLA": [bar("2025-03-10", "5Min")]}), collector.provider.Denied(), OSError()):
            for responses in ([bad], [empty, bad]):
                report = {}
                with self.assertRaises((ValueError, collector.provider.Denied, OSError)):
                    collector.verify(full, name, DAYS, Mock(side_effect=responses), report)
                self.assertEqual(report, {})
        blocked = Mock(side_effect=AssertionError("an unrelated gap cannot trigger the exception"))
        rows.pop()
        with self.assertRaises(ValueError):
            collector.verify(full, name, DAYS, blocked)
        daily = "1Day-2025-01-01.json"
        batch = collector.period(source, daily, DAYS)
        series = batch["rows"]["TSLA"]
        series[:] = [r for r in series if r[0][:10] != "2025-03-10"]
        with self.assertRaises(ValueError):
            collector.verify(batch, daily, DAYS, blocked)

    def test_verify_only_never_creates_or_repairs_a_directory(self):
        with self.assertRaises(FileNotFoundError):
            collector.collect(self.folder, verify_only=True)
        self.assertFalse(self.folder.exists())
        self.folder.mkdir()
        with self.assertRaises(ValueError):
            collector.collect(self.folder, verify_only=True)
        self.assertFalse(os.listdir(self.folder))

    def test_rate_limit_and_bounded_transport_retries(self):
        read = collector.throttled(Mock(side_effect=[OSError(), OSError(), 1, 2]))
        self.assertEqual(read("calendar"), 1)
        self.assertEqual(read("bars"), 2)
        self.assertEqual(self.clock.sleep.call_args_list, [call(3), call(6), call(1)])
        get = Mock(side_effect=OSError(PRIVATE))
        with self.assertRaises(OSError):
            collector.collect(self.folder, get)
        self.assertEqual(get.call_count, 3)
        self.assertFalse(list(self.folder.iterdir()))

    def test_missing_day_bad_calendar_or_early_run_writes_nothing(self):
        for raw in (CALENDAR[:-1], CALENDAR[1:], CALENDAR + CALENDAR[:1],
                    [{**CALENDAR[0], "close": "13:00"}, *CALENDAR[1:]],
                    [{**CALENDAR[0], "secret": PRIVATE}, *CALENDAR[1:]]):
            with self.assertRaises(ValueError):
                collector.collect(self.folder, Mock(return_value=raw))
        with patch.object(collector, "now", return_value=dt.datetime.fromisoformat("2026-12-19T04:59:59Z")):
            with self.assertRaises(ValueError):
                collector.collect(self.folder)
        self.assertFalse(list(self.folder.iterdir()))

    def test_invalid_bars_and_withdrawals_fail_before_next_partition(self):
        def mutate(**values):
            return lambda page: page["bars"]["TSLA"][0].update(values)

        for alter in (lambda p: p.update(displayMaskAll=True), lambda p: p.update(isPartial=True),
                      lambda p: p.update(feed="sip"), lambda p: p.update(error=PRIVATE),
                      lambda p: p.pop("next_page_token"), lambda p: p["bars"].update(UNKNOWN=[]),
                      lambda p: p["bars"]["TSLA"].pop(), lambda p: p["bars"]["TSLA"].reverse(),
                      lambda p: p["bars"]["TSLA"].insert(1, p["bars"]["TSLA"][0]),
                      mutate(t="2020-12-31T05:00:00Z"), mutate(t="2021-01-04T04:00:00Z"),
                      mutate(n=True), mutate(vw=PRIVATE), mutate(o=False), mutate(c=14),
                      mutate(h=float("inf")), mutate(v=2**53), mutate(v=True), mutate(v=0.5),
                      mutate(tradeUpdate="canceled"), mutate(venue="sip"), mutate(invalidateQuote=True)):
            def broken(kind, **params):
                result = source(kind, **params)
                if kind == "bars":
                    alter(result)
                return result

            with self.assertRaises(ValueError):
                collector.collect(self.folder, broken)
            self.assertEqual(os.listdir(self.folder), ["days.json"])

    def test_older_cursor_denial_or_failure_writes_no_partial_period(self):
        row = bar("2026-12-01", "5Min")
        first = dict(bars={"TSLA": [row]}, next_page_token=PRIVATE)
        for terminal in (first, {"bars": {}, "next_page_token": None}, {**first, "status": 403},
                         {**first, "next_page_token": ""}, {**first, "next_page_token": 0}):
            with self.assertRaises(ValueError):
                collector.period(Mock(side_effect=[first, terminal]), LAST, DAYS)
        with patch.object(collector, "MAX_PAGES", 1):
            with self.assertRaises(ValueError):
                collector.period(Mock(return_value=first), LAST, DAYS)

    def test_short_pages_in_busy_months_require_the_final_cursor(self):
        for month in ("2026-07", "2026-10"):
            name = f"5Min-{month}-01.json"
            rows = []
            for day in DAYS:
                if day.startswith(month):
                    first = bar(day, "5Min")
                    opening = collector.feed.stamp(first["t"])
                    for minute in (0, 5, 10):
                        rows.append({**first, "t": collector.provider.utc(opening + dt.timedelta(minutes=minute))})
            self.assertGreater(len(rows), 46)
            for pages in (23, 45, 46):
                def short_page(kind, **params):
                    index = int(params.get("page_token", "0"))
                    last = index + 1 == pages
                    return dict(bars={"TSLA": rows[index:] if last else [rows[index]]},
                                next_page_token=None if last else str(index + 1))

                read = Mock(side_effect=short_page)
                with self.subTest(month=month, pages=pages):
                    if pages <= 45:
                        batch = collector.period(read, name, DAYS)
                        expected = [[row[k] for k in collector.KEYS] for row in rows]
                        self.assertEqual(batch["rows"]["TSLA"], expected)
                    else:
                        with self.assertRaisesRegex(ValueError, "incomplete archive pagination"):
                            collector.period(read, name, DAYS)
                    self.assertEqual(read.call_count, min(pages, 45))

    def test_resume_revalidates_even_previously_complete_files(self):
        collector.collect(self.folder, source)
        path = self.folder / LAST
        original = json.loads(path.read_bytes())
        series = original["rows"]["TSLA"]
        for bad in (dict(feed="sip"), dict(timeframe="1Min"), dict(asOf="2026-12-20T06:00:00Z"),
                    dict(asOf="2026-12-18T20:00:00Z"), dict(rows={}), dict(secret=PRIVATE),
                    dict(rows={**original["rows"], "TSLA": [*series[:-1], ["2026-12-18T14:31:00Z", 1, 2, 1, 2, 0]]})):
            value = json.dumps({**original, **bad})
            path.write_text(value)
            with self.assertRaises(ValueError):
                collector.collect(self.folder)
            self.assertEqual(path.read_text(), value)

    def test_destination_guards_never_replace_existing_files(self):
        self.folder.mkdir()
        alias = self.root / "alias"
        alias.symlink_to(self.folder)
        with self.assertRaises(ValueError):
            collector.collect(alias)
        target = self.root / "other"
        target.write_text(PRIVATE)
        days = self.folder / "days.json"
        for link in (days.symlink_to, days.hardlink_to):
            link(target)
            with self.assertRaises(ValueError):
                collector.collect(self.folder)
            days.unlink()
        self.assertEqual(target.read_text(), PRIVATE)
        (self.folder / "other").write_text(PRIVATE)
        with self.assertRaises(ValueError):
            collector.collect(self.folder)
        (self.folder / "other").unlink()

        def raced(kind, **params):
            days.write_text(PRIVATE)
            return source(kind, **params)

        with self.assertRaises(FileExistsError):
            collector.collect(self.folder, raced)
        self.assertEqual(days.read_text(), PRIVATE)
        self.assertEqual(os.listdir(self.folder), ["days.json"])

    def test_cli_error_messages_never_print_provider_payloads(self):
        with patch.object(sys, "argv", [str(SCRIPT), str(self.folder)]), patch.object(sys, "stderr", io.StringIO()) as err, \
                patch.object(collector, "collect", side_effect=ValueError(PRIVATE)):
            with self.assertRaises(SystemExit) as exit_:
                collector.main()
            self.assertEqual(exit_.exception.code, 1)
            self.assertNotIn(PRIVATE, err.getvalue())


if __name__ == "__main__":
    unittest.main()
