"""Synthetic, offline end-to-end tests of the fixed-range public IEX archive."""
import datetime as dt
import json
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zoneinfo import ZoneInfo


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/export-stock-archive.py"
SYMBOLS = tuple(runpy.run_path(str(SCRIPT))["SYMBOLS"])
NY = ZoneInfo("America/New_York")
LAST = dt.date(2026, 12, 18)
STAMP = "2026-12-18T22:00:00.000000Z"
DAY = dt.timedelta(days=1)
PRICE = [10.5, 13, 9, 11, 91]
NATIVE = [25, 30, 23, 27.125, 987654]
PRIVATE = "never-emit-fixture-value"


def save(path, obj):
    path.write_text(json.dumps(obj, separators=(",", ":")), encoding="ascii")


def read(path):
    return json.loads(path.read_bytes())


def stamp(day, hour):
    local = dt.datetime.combine(day, dt.time(hour), NY)
    return local.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        home = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.raw, self.history, self.out = home / "raw", home / "history", home / "out"
        self.raw.mkdir()
        self.history.mkdir()
        day, calendar = dt.date(2021, 1, 1), []
        while day <= LAST:
            if day.weekday() < 5:
                close = "13:00" if str(day) == "2026-11-27" else "16:00"
                calendar.append(dict(date=str(day), open="09:30", close=close))
            day += DAY
        save(self.raw / "days.json", calendar)
        for symbol in SYMBOLS:
            common = dict(version=1, symbol=symbol, generatedAt=STAMP)
            windows = dict.fromkeys(("1W", "1Y", "5Y", "ALL"))
            save(self.history / f"{symbol}.json", dict(common, windows=windows))
            for page in range(1, 4):
                save(self.history / f"{symbol}.w{page}.json", dict(common, page=page, baseDate=None, window=None))
        for n in range(61):
            start = dt.date(2021 + (11 + n) // 12, (11 + n) % 12 + 1, 1)
            self.period("5Min", start, min((start + 32 * DAY).replace(day=1) - DAY, LAST))
        for year in range(2021, 2027):
            self.period("1Day", dt.date(year, 1, 1), min(dt.date(year, 12, 31), LAST))
        self.final = self.raw / "5Min-2026-12-01.json"

    def period(self, frame, start, end):
        rows = {s: [] for s in SYMBOLS}
        first = start
        while first.weekday() >= 5:
            first += DAY
        rows["NVDA"] = [[stamp(first, 0 if frame == "1Day" else 10), *PRICE]]
        save(self.raw / f"{frame}-{start}.json", dict(start=str(start), end=str(end), asOf=STAMP,
             feed="iex", timeframe=frame, adjustment="raw", rows=rows))

    def add(self, period, *times, symbol="AAPL"):
        path = self.raw / (period + ".json")
        data = read(path)
        values = NATIVE if period.startswith("1Day") else PRICE
        data["rows"][symbol] = [[time, *values] for time in times]
        save(path, data)

    def export(self, success=True):
        result = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), str(self.raw), str(self.out),
                                 "--history", str(self.history)], cwd=self.raw.parent, timeout=30,
                                env={"PATH": "/usr/bin:/bin"}, stdin=subprocess.DEVNULL, capture_output=True)
        self.assertNotIn(PRIVATE.encode(), result.stdout + result.stderr)
        self.assertEqual(result.returncode == 0, success, result.stderr[:500])

    def test_projection_calendar_gaps_and_daily_source(self):
        self.add("5Min-2021-12-01", "2021-12-01T14:30:00Z")
        self.add("5Min-2024-03-01", "2024-03-08T14:30:00Z", "2024-03-11T13:30:00Z",
                 "2024-03-11T13:40:00Z", "2024-03-11T19:55:00Z", "2024-03-11T20:00:00Z")
        self.add("5Min-2026-11-01", "2026-11-27T17:55:00Z", "2026-11-27T18:00:00Z")
        self.add("5Min-2026-12-01", "2026-12-18T14:25:00Z", "2026-12-18T14:30:00Z",
                 "2026-12-18T20:55:00Z", "2026-12-18T21:00:00Z")
        self.add("1Day-2021-01-01", "2021-11-30T05:00:00Z", "2021-12-01T05:00:00Z")
        self.add("1Day-2024-01-01", "2024-03-11T04:00:00Z")
        self.add("1Day-2026-01-01", "2026-12-18T05:00:00Z")
        self.export()
        self.assertEqual(len(SYMBOLS), 29)
        as_of = read(self.out / "AAPL.json")["asOf"]
        self.assertRegex(as_of, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$")
        header = dict(version=1, feed="iex", adjustment="raw", asOf=as_of)
        expected = {s + ".json" for s in SYMBOLS}
        for symbol in SYMBOLS:
            main = read(self.out / (symbol + ".json"))
            self.assertEqual(main, dict(header, symbol=symbol, first="2021-12-01", last=str(LAST),
                                        daily=main["daily"], quarters=main["quarters"]))
            if symbol not in ("NVDA", "AAPL"):
                self.assertEqual((main["daily"], main["quarters"]), ([], []))
            for q in main["quarters"]:
                name = f"{symbol}.{q}.json"
                expected.add(name)
                part = read(self.out / name)
                self.assertEqual(part, dict(header, symbol=symbol, quarter=q, days=part["days"]))
        self.assertEqual({p.name for p in self.out.iterdir()}, expected)
        self.assertEqual(len(read(self.out / "NVDA.json")["quarters"]), 21)
        main = read(self.out / "AAPL.json")
        self.assertEqual(main["daily"], [[d, *NATIVE] for d in ("2021-12-01", "2024-03-11", "2026-12-18")])
        self.assertEqual(main["quarters"], ["2026-10", "2024-01", "2021-10"])
        for q, days in {"2021-10": [("2021-12-01", [0])],
                        "2024-01": [("2024-03-08", [0]), ("2024-03-11", [0, 10, 385])],
                        "2026-10": [("2026-11-27", [205]), ("2026-12-18", [0, 385])]}.items():
            self.assertEqual(read(self.out / f"AAPL.{q}.json")["days"],
                             [[d, [[offset, *PRICE] for offset in offsets]] for d, offsets in days])

    def test_reused_tickers_begin_at_current_listing_for_daily_and_intraday(self):
        days = ["2026-06-11", "2026-06-12", "2026-06-23", "2026-06-24", "2026-06-25"]
        expected = {"SPCX": days[1:], "RAM": days[3:], "AAPL": days}
        for symbol in expected:
            self.add("1Day-2025-01-01", "2025-12-01T05:00:00Z", symbol=symbol)
            self.add("5Min-2025-12-01", "2025-12-01T14:30:00Z", symbol=symbol)
            self.add("1Day-2026-01-01", *(day + "T04:00:00Z" for day in days), symbol=symbol)
            self.add("5Min-2026-06-01", *(day + "T13:30:00Z" for day in days), symbol=symbol)
        self.export()
        for symbol, current in expected.items():
            main = read(self.out / f"{symbol}.json")
            prior = ["2025-12-01"] if symbol == "AAPL" else []
            self.assertEqual(main["daily"], [[d, *NATIVE] for d in prior + current])
            self.assertEqual(main["quarters"], ["2026-04", "2025-10"] if prior else ["2026-04"])
            self.assertEqual((self.out / f"{symbol}.2025-10.json").exists(), bool(prior))
            self.assertEqual(read(self.out / f"{symbol}.2026-04.json")["days"],
                             [[d, [[0, *PRICE]]] for d in current])

    def test_reused_symbol_withdrawal_on_first_day_never_restores_previous_security(self):
        for symbol, first in (("SPCX", "2026-06-12"), ("RAM", "2026-06-24")):
            path = self.history / f"{symbol}.json"
            save(path, dict(read(path), affectedAt={first: STAMP}))
            self.add("1Day-2026-01-01", "2026-06-11T04:00:00Z", first + "T04:00:00Z", symbol=symbol)
            self.add("5Min-2026-06-01", "2026-06-11T13:30:00Z", first + "T13:30:00Z", symbol=symbol)
        self.export()
        for symbol in ("SPCX", "RAM"):
            main = read(self.out / f"{symbol}.json")
            self.assertEqual((main["daily"], main["quarters"]), ([], []))
            self.assertFalse((self.out / f"{symbol}.2026-04.json").exists())

    def test_main_and_all_page_withdrawals_block_both_grains(self):
        days = [f"2026-12-{n}" for n in range(14, 19)]
        for suffix, date in zip(("", ".w1", ".w2", ".w3"), days):
            path = self.history / f"AAPL{suffix}.json"
            save(path, dict(read(path), affectedAt={date: STAMP}))
        self.add("1Day-2026-01-01", *(d + "T05:00:00Z" for d in days))
        self.add("5Min-2026-12-01", *(d + "T14:30:00Z" for d in days))
        self.export()
        self.assertEqual(read(self.out / "AAPL.json")["daily"], [[days[-1], *NATIVE]])
        self.assertEqual(read(self.out / "AAPL.2026-10.json")["days"], [[days[-1], [[0, *PRICE]]]])

    def extend_history(self):
        self.assertEqual(len(list(self.history.iterdir())), 116)
        for symbol in SYMBOLS:
            template = read(self.history / f"{symbol}.w3.json")
            for page in range(4, 13):
                save(self.history / f"{symbol}.w{page}.json", dict(template, page=page))
        expected = {f"{s}.json" for s in SYMBOLS}
        expected.update(f"{s}.w{p}.json" for s in SYMBOLS for p in range(1, 13))
        self.assertEqual(len(expected), 377)
        self.assertEqual({p.name for p in self.history.iterdir()}, expected)

    def test_twelve_distinct_page_withdrawals_and_nested_last_page_block_both_grains(self):
        self.extend_history()
        days = [row["date"] for row in read(self.raw / "days.json") if row["date"].startswith("2026-12")]
        self.assertEqual(len(days), 14)
        for page, day in enumerate(days[:12], 1):
            path = self.history / f"AAPL.w{page}.json"
            payload = dict(read(path), affectedAt={day: STAMP})
            if page == 12:
                payload["window"] = dict(symbol="AAPL", historyAffectedTradingDates=[days[12]])
            save(path, payload)
        self.add("1Day-2026-01-01", *(d + "T05:00:00Z" for d in days))
        self.add("5Min-2026-12-01", *(d + "T14:30:00Z" for d in days))
        self.export()
        self.assertEqual(read(self.out / "AAPL.json")["daily"], [[days[-1], *NATIVE]])
        self.assertEqual(read(self.out / "AAPL.2026-10.json")["days"], [[days[-1], [[0, *PRICE]]]])
        self.assertIn([days[0], [[30, *PRICE]]], read(self.out / "NVDA.2026-10.json")["days"])

    def test_partial_upgrade_or_inexact_twelve_page_set_never_publishes(self):
        extra = self.history / "AAPL.w4.json"
        save(extra, dict(read(self.history / "AAPL.w3.json"), page=4))
        self.export(False)
        self.assertFalse(self.out.exists())
        extra.unlink()
        self.extend_history()
        middle = self.history / "NVDA.w7.json"
        original = read(middle)
        middle.unlink()
        self.export(False)
        self.assertFalse(self.out.exists())
        wrong = self.history / "NVDA.w07.json"
        save(wrong, original)
        self.assertEqual(len(list(self.history.iterdir())), 377)
        self.export(False)
        self.assertFalse(self.out.exists())
        wrong.rename(middle)
        save(self.history / "NVDA.w13.json", dict(original, page=13))
        self.export(False)
        self.assertFalse(self.out.exists())

    def test_missing_inputs_never_publish_partial_output(self):
        for path in (self.raw / "days.json", self.raw / "1Day-2021-01-01.json", self.final,
                     self.history / "AAPL.json", self.history / "NVDA.w3.json"):
            with self.subTest(missing=path.name):
                data = path.read_bytes()
                path.unlink()
                self.export(False)
                self.assertFalse(self.out.exists())
                path.write_bytes(data)

    def test_bad_final_batch_is_rejected_without_disclosing_values(self):
        original = read(self.final)
        rows = original["rows"]
        good = rows["NVDA"][0]
        changes = [dict(feed="sip"), dict(adjustment="all"), dict(end="2026-12-19"),
                   dict(timeframe="1Day"), dict(secret=PRIVATE), dict(rows={**rows, PRIVATE: []}),
                   dict(rows={s: [] for s in SYMBOLS}), dict(rows={s: v for s, v in rows.items() if s != "MU"})]
        for bad in ([good, good], [[good[0], *PRICE, PRIVATE]], [["2026-12-19T14:30:00Z", *PRICE]],
                    [["2026-12-01T14:31:00Z", *PRICE]], [["2026-12-01T14:30:01Z", *PRICE]],
                    [["2026-11-30T14:30:00Z", *PRICE]], [[good[0], True, *PRICE[1:]]],
                    [[good[0], 11, 9, 10, 11, 5]], [[good[0], 0, 13, 0, 11, 5]],
                    [[good[0], 11, float("inf"), 10, 11, 5]], [[*good[:-1], -1]],
                    [[*good[:-1], True]], [[*good[:-1], 1.5]], [[*good[:-1], 2**53]]):
            changes.append(dict(rows={**rows, "NVDA": bad}))
        for i, change in enumerate(changes):
            with self.subTest(case=i):
                save(self.final, {**original, **change})
                self.export(False)
                self.assertFalse(self.out.exists())

    def test_invalid_calendar_or_blacklist_cannot_be_ignored(self):
        days = self.raw / "days.json"
        calendar = read(days)
        main = self.history / "AAPL.json"
        page = self.history / "AAPL.w2.json"
        for path, broken in (
                (days, []), (days, calendar + calendar[-1:]),
                (days, [*calendar[:-1], dict(calendar[-1], close="19:00")]),
                (days, [*calendar[:-1], dict(calendar[-1], date="2026-12-32")]),
                (main, dict(read(main), symbol="NVDA")),
                (page, dict(read(page), page=3)),
                (main, dict(read(main), affectedAt={"2026-02-30": STAMP})),
                (page, dict(read(page), affectedAt={"2026-12-18": PRIVATE}))):
            with self.subTest(file=path.name, kind=str(broken)[-80:]):
                original = path.read_bytes()
                save(path, broken)
                self.export(False)
                self.assertFalse(self.out.exists())
                path.write_bytes(original)

    def test_symlinks_cannot_redirect_input_or_output(self):
        for path in (self.final, self.history / "AAPL.w3.json"):
            with self.subTest(file=path.name):
                moved = self.raw.parent / path.name
                path.rename(moved)
                path.symlink_to(moved)
                self.export(False)
                self.assertFalse(self.out.exists())
                path.unlink()
                moved.rename(path)
        empty = self.raw.parent / "elsewhere"
        empty.mkdir()
        self.out.symlink_to(empty, target_is_directory=True)
        self.export(False)
        self.assertTrue(self.out.is_symlink())
        self.assertFalse(any(empty.iterdir()))

    def test_precreated_empty_destination(self):
        self.out.mkdir()
        self.export()
        self.assertEqual(read(self.out / "AAPL.json")["symbol"], "AAPL")

    def test_existing_output_survives_error(self):
        self.out.mkdir()
        marker = self.out / "AAPL.json"
        marker.write_bytes(b"previous")
        self.final.write_text('{"broken":')
        self.export(False)
        self.assertEqual(list(self.out.iterdir()), [marker])
        self.assertEqual(marker.read_bytes(), b"previous")


if __name__ == "__main__":
    unittest.main()
