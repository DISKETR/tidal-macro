"""Offline tests for Alpaca calendar, BOATS/SIP minute and overnight quote projections."""
import copy
import datetime as dt
import importlib.util
import json
from pathlib import Path
import unittest


SPEC = importlib.util.spec_from_file_location("venue_model", Path(__file__).resolve().parents[1] / "scripts/venue_model.py")
venue = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(venue)
SYMBOL = "AAPL"
PHASES = ("overnight", "pre", "regular", "post")
NIGHT, PRE = "2025-03-10T00:00:00.000Z", "2025-03-10T08:00:00.000Z"
OPEN, CLOSE, END = "2025-03-10T13:30:00.000Z", "2025-03-10T20:00:00.000Z", "2025-03-11T00:00:00.000Z"
STARTS = (NIGHT, PRE, OPEN, CLOSE)


def utc(t):
    return dt.datetime.fromisoformat(t.replace("Z", "+00:00"))


def shift(t, **kwargs):
    return (utc(t) + dt.timedelta(**kwargs)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def calendar(*days, short=""):
    return [dict(date=d, open="09:30", close="13:00" if d == short else "16:00") for d in days]


def full_day():
    return venue.plan(calendar("2025-03-06", "2025-03-07", "2025-03-10"), utc(shift(END, minutes=16)))


def bar(t, **changes):
    return {**dict(t=t, o=99, h=101, l=98, c=100, v=42), **changes}


def build():
    return venue.build(SYMBOL, full_day(), 98.25, {"t": NIGHT, "bp": 99, "ap": 100},
                       [bar(NIGHT)], [bar(t) for t in STARTS[1:]])


class TradingCalendar(unittest.TestCase):
    def test_switches_on_sunday_night_and_keeps_last_trading_day(self):
        dates = calendar("2025-03-10", "2025-03-06", "2025-03-07")
        before = venue.plan(dates, utc(shift(NIGHT, milliseconds=-1)))
        self.assertEqual((before["tradeDate"], before["previousDate"]), ("2025-03-07", "2025-03-06"))
        self.assertEqual(before["through"], "2025-03-08T01:00:00.000Z")
        expected = dict(generatedAt=NIGHT, tradeDate="2025-03-10", previousDate="2025-03-07",
                        nightStart=NIGHT, preStart=PRE, open=OPEN, close=CLOSE, end=END, through=NIGHT)
        # The input clock can be in a timezone other than UTC or New York.
        self.assertEqual(venue.plan(dates, utc(NIGHT).astimezone(dt.timezone(dt.timedelta(hours=8)))), expected)
        self.assertEqual(full_day()["through"], END)

    def test_fall_dst_weekend_changes_utc_offsets(self):
        dates = calendar("2025-10-30", "2025-10-31", "2025-11-03")
        before = venue.plan(dates, utc("2025-11-03T00:59:59.999Z"))
        after = venue.plan(dates, utc("2025-11-03T01:00:00Z"))
        self.assertEqual(before["open"], "2025-10-31T13:30:00.000Z")
        self.assertEqual(after["nightStart"], "2025-11-03T01:00:00.000Z")
        self.assertEqual(after["preStart"], "2025-11-03T09:00:00.000Z")
        self.assertEqual(after["open"], "2025-11-03T14:30:00.000Z")
        self.assertEqual(after["close"], "2025-11-03T21:00:00.000Z")
        self.assertEqual(after["end"], "2025-11-04T01:00:00.000Z")

    def test_holiday_short_day_uses_calendar_not_previous_weekday(self):
        dates = calendar("2025-11-25", "2025-11-26", "2025-11-28", "2025-12-01", short="2025-11-28")
        layout = venue.plan(dates, utc("2025-11-29T03:59:59.123999Z"))
        self.assertEqual(layout["tradeDate"], "2025-11-28")
        self.assertEqual(layout["previousDate"], "2025-11-26")
        self.assertEqual(layout["generatedAt"], "2025-11-29T03:59:59.123Z")
        self.assertEqual(layout["nightStart"], "2025-11-28T01:00:00.000Z")
        self.assertEqual(layout["close"], "2025-11-28T18:00:00.000Z")
        self.assertEqual(layout["end"], "2025-11-28T22:00:00.000Z")
        self.assertEqual(layout["through"], layout["end"])
        d = venue.build(SYMBOL, layout, None, None, None, [bar(layout["close"]), bar(layout["end"])])
        self.assertEqual([b["time"] for b in d["sessions"]["post"]], [layout["close"]])

    def test_rejects_ambiguous_or_invalid_calendar_and_naive_clock(self):
        dates = calendar("2025-03-07", "2025-03-10")
        for invalid in ([], None, dates[:1], dates + [None], dates + calendar("2025-03-09"),
                        dates + calendar("2025-02-29"), dates + calendar("20250311"),
                        dates + calendar("2025-03-10", short="2025-03-10"),
                        dates + [dict(dates[0], open="8:00")], dates + [dict(dates[1], close="15:00")]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                venue.plan(invalid, utc(NIGHT))
        with self.assertRaises(ValueError):
            venue.plan(dates, dt.datetime(2025, 3, 11))
        with self.assertRaises(ValueError):
            venue.build(SYMBOL, {**full_day(), "through": OPEN}, 99, None, [], [])

    def test_floor_and_minute_completion_are_exact(self):
        dates = calendar("2025-03-07", "2025-03-10")
        for now, expected, count in ((NIGHT, NIGHT, 0), (shift(NIGHT, minutes=16), NIGHT, 0),
                                     (shift(NIGHT, minutes=17, milliseconds=-1), NIGHT, 0),
                                     (shift(NIGHT, minutes=17), shift(NIGHT, minutes=1), 1)):
            layout = venue.plan(dates, utc(now))
            self.assertEqual(layout["through"], expected)
            doc = venue.build(SYMBOL, layout, None, None, [bar(NIGHT), bar(shift(NIGHT, minutes=1))], [])
            self.assertEqual(len(doc["sessions"]["overnight"]), count)


class ProviderInputs(unittest.TestCase):
    def test_complete_minute_coverage_has_no_overlap(self):
        rows = [bar(shift(NIGHT, minutes=n)) for n in range(1440)]
        for short, counts in (("", [480, 330, 390, 240]), ("2025-03-10", [480, 330, 210, 240])):
            dates = calendar("2025-03-07", "2025-03-10", short=short)
            layout = venue.plan(dates, utc(shift(END, minutes=16)))
            doc = venue.build(SYMBOL, layout, None, None, rows[:480], rows[480:])
            self.assertEqual([len(doc["sessions"][key]) for key in PHASES], counts)
            times = [b["time"] for key in PHASES for b in doc["sessions"][key]]
            self.assertEqual(times, [row["t"] for row in rows[:sum(counts)]])

    def test_null_versus_no_trades_and_symbol_isolation(self):
        empty = venue.build(SYMBOL, full_day(), None, None, None, [])
        self.assertEqual(empty["sessions"], {"overnight": None, "pre": [], "regular": [], "post": []})
        self.assertIsNone(empty["previousClose"])
        self.assertIsNone(empty["reference"])
        opposite = venue.build(SYMBOL, full_day(), float("nan"), None, [], None)
        self.assertEqual(opposite["sessions"], {"overnight": [], "pre": None, "regular": None, "post": None})
        self.assertIsNone(opposite["previousClose"])
        for invalid in ({"S": "NVDA"}, {"symbol": "NVDA"}, {"feed": "iex"}, {"source": "other"},
                        {"adjustment": "split"}, {"isMock": True}, {"timeframe": "5Min"}, {"inProgress": True}):
            rows = [bar(PRE), bar(OPEN, **invalid), bar(CLOSE)]
            doc = venue.build(SYMBOL, full_day(), 1, None, [bar(NIGHT, **invalid)], rows)
            self.assertIsNone(doc["sessions"]["overnight"])
            self.assertIsNone(doc["sessions"]["regular"])
            self.assertEqual(len(doc["sessions"]["pre"]), 1)
            self.assertEqual(len(doc["sessions"]["post"]), 1)

    def test_boundaries_sort_and_duplicate_handling(self):
        last = [shift(t, minutes=-1) for t in (PRE, OPEN, CLOSE, END)]
        boats = [bar(last[0]), bar(NIGHT), bar(PRE), bar(shift(NIGHT, minutes=-1)), bar(NIGHT)]
        sip = [bar(t) for t in (END, last[3], CLOSE, last[2], OPEN, last[1], PRE, NIGHT, PRE)]
        doc = venue.build(SYMBOL, full_day(), 100, None, boats, sip)
        for i, key in enumerate(PHASES):
            self.assertEqual([row["time"] for row in doc["sessions"][key]], [STARTS[i], last[i]])
        sip.append(bar(PRE, c=101))
        duplicate = venue.build(SYMBOL, full_day(), 100, None, boats, sip)
        self.assertIsNone(duplicate["sessions"]["pre"])
        self.assertEqual(duplicate["sessions"]["regular"], doc["sessions"]["regular"])

    def test_normalizes_raw_alpaca_minutes_without_releasing_unrelated_fields(self):
        source = dict(S=SYMBOL, feed="boats", source="alpaca", v=0.0, private="secret", n=99, vw=111)
        boats = [bar("2025-03-10T00:00:00Z", **source)]
        quote = dict(t="2025-03-10T07:59:59.999999999Z", bp=50, ap=50, feed="overnight", extra="secret")
        doc = venue.build(SYMBOL, full_day(), 100, quote, boats, [bar(OPEN, feed="sip", extra="secret")])
        self.assertEqual(doc["reference"], dict(time="2025-03-10T07:59:59.999Z", bid=50, ask=50))
        self.assertEqual(doc["sessions"]["overnight"], [dict(time=NIGHT, open=99, high=101, low=98, close=100, volume=0)])
        self.assertIs(type(doc["sessions"]["overnight"][0]["volume"]), int)
        self.assertNotIn("secret", json.dumps(doc))
        self.assertNotIn("vw", json.dumps(doc))
        self.assertNotIn("time", boats[0])

    def test_reference_is_quote_only_and_preserves_submillisecond_order(self):
        dates = calendar("2025-03-07", "2025-03-10")
        generated = "2025-03-10T00:02:01.123Z"
        layout = venue.plan(dates, utc(generated))
        quote = dict(t=generated, bp=99, ap=100)
        doc = venue.build(SYMBOL, layout, 100, quote, [], [])
        self.assertEqual(doc["reference"], dict(time=generated, bid=99, ask=100))
        self.assertEqual(doc["through"], NIGHT)
        self.assertEqual(doc["sessions"]["overnight"], [])
        for change in (dict(t="2025-03-10T00:02:01.123000001Z"), dict(t=shift(NIGHT, milliseconds=-1)),
                       dict(t=PRE), dict(t="private"), dict(bp=True), dict(ap=float("inf")), dict(bp=0),
                       dict(bp=101), dict(symbol="NVDA"), dict(feed="sip")):
            self.assertIsNone(venue.build(SYMBOL, layout, 100, {**quote, **change}, [], [])["reference"])
        self.assertIsNone(venue.build(SYMBOL, full_day(), None, dict(quote, t=PRE), [], [])["reference"])

    def test_malformed_prices_volumes_or_times_are_not_published(self):
        for change in (dict(o=False), dict(c=0), dict(h=99), dict(l=101), dict(c=float("nan")),
                       dict(h=float("inf")), dict(v=0.5), dict(v=-1), dict(v=2**53), dict(v=False),
                       dict(t="2025-03-10T00:00:00.000000001Z"), dict(t="2025-03-10T00:00:01Z"),
                       dict(t="2025-03-10T00:00:00"), dict(t="not a time")):
            doc = venue.build(SYMBOL, full_day(), 10, None, [{**bar(NIGHT), **change}], [])
            self.assertIsNone(doc["sessions"]["overnight"])
            self.assertEqual(doc["sessions"]["regular"], [])


class StrictPublicDocument(unittest.TestCase):
    def test_readback_is_exact_with_required_keys_only(self):
        doc = json.loads(json.dumps(build(), allow_nan=False))
        self.assertIs(venue.checked(doc, SYMBOL), doc)
        with self.assertRaises(ValueError):
            venue.checked(doc, "NVDA")
        for parent in ((), ("sessions",), ("reference",), ("sessions", "post", 0)):
            mutated = copy.deepcopy(doc)
            row = mutated
            for key in parent:
                row = row[key]
            row["private"] = "unexpected"
            with self.assertRaises(ValueError):
                venue.checked(mutated, SYMBOL)
        for key in doc:
            with self.assertRaises(ValueError):
                venue.checked({k: v for k, v in doc.items() if k != key}, SYMBOL)

    def test_rejects_unverified_clocks_bad_session_rows_and_reference(self):
        doc = build()
        for path, value in (
            (("version",), True), (("symbol",), "NVDA"), (("tradeDate",), "2025-03-09"),
            (("tradeDate",), "2025-02-29"), (("previousDate",), "2025-03-08"),
            (("previousDate",), doc["tradeDate"]), (("previousClose",), False),
            (("generatedAt",), shift(NIGHT, milliseconds=-1)), (("generatedAt",), "2025-03-11T00:16:00Z"),
            (("through",), shift(END, minutes=-1)), (("end",), shift(END, hours=-3)),
            (("open",), shift(OPEN, minutes=1)), (("nightStart",), shift(NIGHT, minutes=1)),
            (("reference", "ask"), 1), (("reference", "bid"), float("nan")), (("reference", "time"), PRE),
            (("sessions", "overnight", 0, "time"), PRE), (("sessions", "regular", 0, "time"), PRE),
            (("sessions", "pre", 0, "time"), shift(PRE, milliseconds=1)),
            (("sessions", "regular", 0, "time"), "2025-03-10T13:30:00Z"),
            (("sessions", "regular", 0, "volume"), False), (("sessions", "post", 0, "low"), 100),
            (("sessions", "post"), [doc["sessions"]["post"][0]] * 2), (("sessions", "regular"), {}),
            (("sessions", "post"), [dict(doc["sessions"]["post"][0], time=shift(CLOSE, minutes=1)),
                                    doc["sessions"]["post"][0]]),
        ):
            mutated = copy.deepcopy(doc)
            target = mutated
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path, value=value), self.assertRaises(ValueError):
                venue.checked(mutated, SYMBOL)

    def test_denies_an_unfinished_minute_and_future_reference(self):
        dates = calendar("2025-03-07", "2025-03-10")
        layout = venue.plan(dates, utc(shift(NIGHT, minutes=17)))
        earlier = venue.build(SYMBOL, layout, None, dict(t=NIGHT, bp=1, ap=2), [bar(NIGHT)], [])
        future = copy.deepcopy(earlier)
        future["reference"]["time"] = shift(layout["generatedAt"], milliseconds=1)
        with self.assertRaises(ValueError):
            venue.checked(future, SYMBOL)
        earlier["sessions"]["overnight"][0]["time"] = shift(NIGHT, minutes=1)
        with self.assertRaises(ValueError):
            venue.checked(earlier, SYMBOL)


if __name__ == "__main__":
    unittest.main()
