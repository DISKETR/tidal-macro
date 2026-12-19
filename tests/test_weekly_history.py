"""In-memory public IEX page collection and strict Git blob validation."""
import copy
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


fx = load(ROOT / "tests/test_publish_stock_history.py")
pub = fx.pub
week = pub.weekly
DAY = dt.timedelta(days=1)
NY = pub.feed.NY
ONE = {"AAPL.json": "AAPL"}


def tick(day, hour=9, minute=30):
    value = dt.datetime.combine(day, dt.time(hour, minute), NY)
    return {"t": week.utc(value), "o": 12, "h": 14, "l": 10, "c": 11, "v": 100}


def calendar(start, end):
    out = []
    day = dt.date.fromisoformat(start)
    while str(day) <= end:
        if day.weekday() < 5 and str(day) not in week.CLOSED:
            close = "13:00" if str(day) in week.SHORT else "16:00"
            out.append(dict(date=str(day), open="09:30", close=close))
        day += DAY
    return out


def source(kind, **params):
    if kind == "calendar":
        return calendar(**params)
    start = pub.feed.stamp(params["start"]).astimezone(NY).date()
    end = pub.feed.stamp(params["end"]).astimezone(NY).date()
    days = calendar(str(start), str(end))
    bars = [tick(dt.date.fromisoformat(item["date"])) for item in days]
    return {"bars": {s: copy.deepcopy(bars) for s in params["symbols"].split(",")}, "next_page_token": None}


class VerifiedPages(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(week, "PAGES", week.LEGACY_PAGES))
        self.enterContext(patch.object(pub, "FILES", ONE))
        self.enterContext(patch.object(pub.extended, "client", side_effect=AssertionError("offline test")))
        self.main = pub.assemble("AAPL", {}, fx.reads(0), fx.at(1))

    def collect(self, get=source, old=None):
        return pub.add_pages({"AAPL.json": self.main}, old or {}, get)

    def test_exchange_calendar_matches_the_web_calendar(self):
        code = (ROOT / "ui/stockResearch/usTradingDates.js").read_text(encoding="utf8")
        self.assertEqual(re.search(r"from='([^']+)',to='([^']+)'", code).groups(), (week.FIRST, week.LAST))
        for name, dates in (("closed", week.CLOSED), ("short", week.SHORT)):
            entries = code.split(f"const {name}=")[1].split("[", 1)[1].split("]", 1)[0]
            self.assertEqual(set(re.findall(r"'([0-9-]+)'", entries)), dates)

    def test_alpaca_calendar_snapshot_including_earlier_history(self):
        # Fingerprint the 1,498 date/open/close triples from /v2/calendar.
        # This detects an edit copied into both runtime calendar definitions.
        rows = calendar("2021-01-01", "2026-12-18")
        self.assertEqual(len(rows), 1498)
        values = "".join(r["date"] + r["open"] + r["close"] for r in rows)
        self.assertEqual(hashlib.sha256(values.encode("ascii")).hexdigest(),
                         "c6da735c00755c62f83631a93960395f6a12d563aabb38dfb5d45cb734051f6a")

    def test_calendar_chaining_holiday_and_real_clocks(self):
        get = Mock(side_effect=source)
        times = [dt.datetime.fromisoformat(fx.at(i)) for i in (2, 3, 4, 5)]
        with patch.object(pub, "now", side_effect=times):
            data = self.collect(get)
        self.assertEqual(len(data), 4)
        self.assertEqual(get.call_count, 4)
        self.assertEqual(data["AAPL.json"]["generatedAt"], fx.at(5))
        self.assertEqual(self.main["generatedAt"], fx.at(1))
        for n, end in enumerate(("2025-03-03", "2025-02-24", "2025-02-14"), 1):
            item = data[f"AAPL.w{n}.json"]
            self.assertEqual(item.keys(), {"version", "symbol", "generatedAt", "baseDate", "page", "window"})
            self.assertEqual((item["page"], item["baseDate"], item["generatedAt"]), (n, "2025-03-10", fx.at(5)))
            window = item["window"]
            self.assertEqual(window["asOf"], fx.at(n+1))
            self.assertEqual(window["tradingDate"], end)
            self.assertEqual(window["requestedEnd"], end + "T21:00:00.000000Z")
            self.assertEqual(window["fetchedThrough"], window["requestedEnd"])
            self.assertEqual(window["regularBarEvidence"], dict(asOf=fx.at(n+1), conflictingTimes=[],
                             verifiedTimes=[b["time"] for b in window["bars"]]))
            self.assertEqual(len(window["bars"]), 5)
            self.assertTrue(window["sparse"])
            req = get.call_args_list[n]
            self.assertEqual(req.args, ("bars",))
            self.assertEqual(req.kwargs, dict(symbols="AAPL", feed="iex", timeframe="5Min", adjustment="raw",
                             sort="asc", limit=8000, start=window["requestedStart"], end=end+"T20:59:59.000000Z"))
        self.assertEqual(pub.checked_batch(json.loads(json.dumps(data))), data)

    def test_dst_and_early_close_are_calendar_based(self):
        spring = week.dates(pub.history, source, dt.date(2025, 3, 17))
        start, slots = spring[0]
        self.assertEqual(week.utc(start), "2025-03-04T05:00:00.000000Z")
        self.assertEqual(week.utc(slots[dt.date(2025, 3, 10)][0]), "2025-03-10T13:30:00.000000Z")
        summer = week.dates(pub.history, source, dt.date(2025, 7, 10))
        start, slots = summer[0]
        end = dt.date(2025, 7, 3)
        self.assertEqual(week.utc(slots[end][1]), "2025-07-03T17:00:00.000000Z")
        bars = [tick(end, 9, 25), tick(end, 9, 30), tick(end, 12, 55)]
        bars[1]["t"] = bars[1]["t"][:-1] + "000Z"
        bars[2].update(private="must not escape", feed="iex")
        row = week.project(pub.history, self.main, start, slots, bars, "2025-07-11T20:00:00Z")
        self.assertEqual([b["time"] for b in row["bars"]],
                         ["2025-07-03T13:30:00.000000Z", "2025-07-03T16:55:00.000000Z"])
        self.assertNotIn("private", json.dumps(row))

    def test_full_regular_coverage_and_no_proof_for_extended_rows(self):
        def full(kind, **params):
            page = source(kind, **params)
            if kind == "bars":
                rows = page["bars"]["AAPL"]
                days = [dt.date.fromisoformat(b["t"][:10]) for b in rows]
                rows.clear()
                for day in days:
                    for m in range(565, 960, 5):
                        rows.append(tick(day, m // 60, m % 60))
                    if day != days[-1]:
                        rows.append(tick(day, 16, 5))
            return page
        batch = self.collect(full)
        for n in week.PAGES:
            window = batch[f"AAPL.w{n}.json"]["window"]
            self.assertEqual(len(window["bars"]), 390)
            self.assertEqual(len(window["regularBarEvidence"]["verifiedTimes"]), 390)
            self.assertFalse(window["sparse"])

    def test_all_pages_of_one_response_verified_together(self):
        def split(kind, **params):
            page = source(kind, **params)
            if kind == "bars":
                bars = page["bars"]["AAPL"]
                if "page_token" in params:
                    self.assertEqual(params["page_token"], "next")
                    page["bars"]["AAPL"] = bars[2:]
                else:
                    page.update(bars={"AAPL": bars[:2]}, next_page_token="next")
            return page
        self.assertEqual(len(self.collect(split)["AAPL.w1.json"]["window"]["bars"]), 5)
        for error in (OSError(), ValueError(), pub.extended.Denied(), None):
            def interrupted(kind, **params):
                if "page_token" in params:
                    if error:
                        raise error
                    return dict(bars={}, next_page_token="next")
                return split(kind, **params)
            self.assert_empty(self.collect(interrupted))

    def test_explicit_cache_degradation_or_proof_is_not_direct_data(self):
        for target in ("page", "row"):
            for fields in (dict(isCached=True), dict(coverageStatus="cached"), dict(isStale=True),
                           dict(coverageStatus="degraded"), dict(isDegraded=True), dict(isFallback=True),
                           dict(isPartial=True), dict(refreshError="provider_unavailable"),
                           dict(asOf=fx.at(0)), dict(observedAt=fx.at(0)), dict(fetchedThrough=fx.at(0)),
                           dict(regularBarEvidence={"asOf": fx.at(0)})):
                def replay(kind, **params):
                    packet = source(kind, **params)
                    if kind == "bars":
                        record = packet if target == "page" else packet["bars"]["AAPL"][-1]
                        record.update(fields)
                    return packet
                with self.subTest(target=target, fields=fields):
                    self.assert_empty(self.collect(replay))

    def test_replay_after_correction_and_withdrawal_when_week_one_moves_to_week_two(self):
        def packet(fields=None, flags=None):
            def get(kind, **params):
                result = source(kind, **params)
                if kind == "bars" and params["end"].startswith("2025-03-03"):
                    result["bars"]["AAPL"][-1].update(fields or {})
                    result.update(flags or {})
                return result
            return get

        first = self.collect()
        first_seen = first["AAPL.w1.json"]["window"]["asOf"]
        correction = packet(dict(c=13, tradeUpdate="corrected"))
        fixed = self.collect(correction, first)
        self.assertEqual(fixed["AAPL.w1.json"]["window"]["bars"][-1]["close"], 13)
        start, sessions = week.dates(pub.history, source, dt.date(2025, 3, 24))[0]
        self.main["generatedAt"] = "2025-03-18T12:01:00.000000Z"
        self.main["windows"]["1W"] = week.project(pub.history, self.main, start, sessions,
                                                  [tick(d) for d in sessions], "2025-03-18T12:00:00.000000Z")
        new = self.collect(correction, fixed)
        self.assertEqual(new["AAPL.w2.json"]["window"]["bars"][-1]["close"], 13)
        self.assertTrue(all(new[f"AAPL.w{n}.json"]["window"] for n in week.PAGES))
        revoked = self.collect(packet(dict(tradeUpdate="canceled")), new)
        self.assertIsNone(revoked["AAPL.w2.json"]["window"])
        cached = dict(asOf=first_seen, coverageStatus="cached", isCached=True, isStale=True)
        for prior in (fixed, revoked):
            for replay in (packet(flags=cached), packet(fields=cached), packet(flags=dict(asOf=first_seen))):
                batch = self.collect(replay, prior)
                self.assertIsNone(batch["AAPL.w2.json"]["window"])
                self.assertIsNone(batch["AAPL.w3.json"]["window"])
                self.assertIsNotNone(batch["AAPL.json"]["windows"]["1W"])

    def test_last_cursor_global_notices_withdraw_earlier_pages(self):
        for target in ("page", "row"):
            for fields in (dict(displayMaskAll=True), dict(error="feed_not_entitled"), dict(status=403),
                           dict(historyAffectedTradingDates=["2025-03-03"])):
                def late(kind, **params):
                    packet = source(kind, **params)
                    if kind != "bars" or not params["end"].startswith("2025-02-14"):
                        return packet
                    if "page_token" not in params:
                        return dict(bars={}, next_page_token="last")
                    record = packet if target == "page" else packet["bars"]["AAPL"][-1]
                    record.update(fields)
                    return packet
                with self.subTest(target=target, fields=fields):
                    self.assert_empty(self.collect(late))

    def assert_empty(self, data):
        self.assertEqual(len(data), 4)
        for n in week.PAGES:
            self.assertIsNone(data[f"AAPL.w{n}.json"]["window"])

    def test_notice_masks_each_containing_page_and_proof(self):
        notices = ["2025-02-10", "2025-02-18", "2025-03-03"]
        original = self.main
        for key in pub.history.WINDOWS:
            raw = fx.reads(2)
            if key == "1W":
                raw[key] = None
                raw["1Y"]["historyAffectedTradingDates"] = notices
            else:
                raw[key]["historyPendingTradingDates"] = notices
                raw[key]["historyIntegrityPending"] = True
            self.main = pub.assemble("AAPL", original, raw, fx.at(3))
            data = self.collect()
            self.assertEqual(set(data["AAPL.json"]["affectedAt"]), set(notices))
            for n, day in enumerate(reversed(notices), 1):
                row = data[f"AAPL.w{n}.json"]["window"]
                self.assertEqual(row["historyAffectedTradingDates"], [day])
                self.assertTrue(all(d[:10] != day for d in row["regularBarEvidence"]["verifiedTimes"]))
                self.assertTrue(all(b["time"][:10] != day for b in row["bars"]))

    def test_denied_main_or_global_notice_makes_no_request(self):
        original = self.main
        for item in ({"1W": {}}, {"ALL": {"displayMaskAll": True}}):
            self.main = pub.assemble("AAPL", original, {**fx.reads(2), **item}, fx.at(3))
            get = Mock(side_effect=AssertionError("no pages allowed"))
            batch = self.collect(get)
            self.assert_empty(batch)
            self.assertIsNone(batch["AAPL.w1.json"]["baseDate"])
            get.assert_not_called()

    def test_network_failure_preserves_primary_and_never_reuses_stale_pages(self):
        old = self.collect()
        raw = fx.reads(2)
        raw["1Y"]["historyPendingTradingDates"] = ["2025-02-18"]
        self.main = pub.assemble("AAPL", self.main, raw, fx.at(3))
        for error in (OSError(), pub.extended.Denied()):
            def interrupted(kind, **params):
                if kind == "bars" and params["end"].startswith("2025-02-24"):
                    raise error
                return source(kind, **params)
            batch = self.collect(interrupted, old)
            self.assertEqual(batch["AAPL.json"]["affectedAt"], {"2025-02-18": fx.at(3)})
            self.assertIsNotNone(batch["AAPL.json"]["windows"]["1W"])
            self.assertEqual(bool(batch["AAPL.w1.json"]["window"]), isinstance(error, OSError))
            self.assertIsNone(batch["AAPL.w2.json"]["window"])
            self.assertIsNone(batch["AAPL.w3.json"]["window"])
        self.assert_empty(self.collect(Mock(side_effect=OSError()), old))

    def test_conflicts_denials_out_of_order_and_wrong_source(self):
        for mutate in (lambda p: p.update(feed="sip"), lambda p: p.update(symbol="NVDA"),
                       lambda p: p.update(isPartial=True), lambda p: p["bars"].update(NVDA=[]),
                       lambda p: p["bars"]["AAPL"].reverse(),
                       lambda p: p["bars"]["AAPL"].append({**p["bars"]["AAPL"][-1], "c": 13})):
            def bad(kind, **params):
                obj = source(kind, **params)
                if kind == "bars":
                    mutate(obj)
                return obj
            self.assert_empty(self.collect(bad))
        for fields in (dict(S="TSLA"), dict(x="P"), dict(timeframe="1Min"), dict(tradeUpdate="canceled"),
                       dict(provisional=True), dict(t="2025-03-03T14:31:00Z"), dict(c=19), dict(v=True),
                       dict(h=float("nan")), dict(isMock=True), dict(historyIntegrityPending=True)):
            def corrupt(kind, **params):
                obj = source(kind, **params)
                if kind == "bars":
                    obj["bars"]["AAPL"][0].update(fields)
                return obj
            self.assert_empty(self.collect(corrupt))

    def test_calendar_rejects_wrong_session_missing_trading_days_and_weekends(self):
        for change in (lambda rows: rows.append(rows[-1]), lambda rows: rows[-1].update(close="14:00"),
                       lambda rows: rows.pop(), lambda rows: rows[-1].update(date="2025-03-09"),
                       lambda rows: next(r for r in rows if r["date"] == "2025-03-03").update(close="13:00"),
                       lambda rows: rows.remove(next(r for r in rows if r["date"] == "2025-03-03")),
                       lambda rows: rows.remove(next(r for r in rows if r["date"] == "2025-02-28"))):
            def broken(kind, **params):
                value = source(kind, **params)
                if kind == "calendar":
                    change(value)
                return value
            self.assert_empty(self.collect(broken))

    def test_blob_cannot_omit_a_whole_day_with_all_its_bars_and_proofs(self):
        data = self.collect()
        page = data["AAPL.w1.json"]["window"]
        page["bars"].pop(1)
        page["regularCalendar"]["sessions"].pop(1)
        page["regularBarEvidence"]["verifiedTimes"].pop(1)
        self.assertEqual(pub.history.project(page, "AAPL", "1W"), page)
        with self.assertRaises(ValueError):
            pub.checked_batch(data)

    def test_public_readback_rejects_mixed_generation_identity_masks_and_shapes(self):
        batch = self.collect()
        for alter in (lambda p: p.pop("AAPL.w3.json"), lambda p: p.update(bad={}),
                      lambda p: p["AAPL.w1.json"].update(symbol="TSLA"),
                      lambda p: p["AAPL.w1.json"].update(page=True),
                      lambda p: p["AAPL.w2.json"].update(version=1.0),
                      lambda p: p["AAPL.w3.json"].update(generatedAt=fx.at(5)),
                      lambda p: p["AAPL.w1.json"].update(baseDate="2025-03-07"),
                      lambda p: p["AAPL.w1.json"].update(window=None),
                      lambda p: p["AAPL.w2.json"].update(window=p["AAPL.w1.json"]["window"]),
                      lambda p: p["AAPL.w2.json"]["window"].update(extra="untrusted"),
                      lambda p: p["AAPL.w2.json"]["window"]["bars"][0].update(vendor="private"),
                      lambda p: p["AAPL.w3.json"]["window"]["regularBarEvidence"]["verifiedTimes"].pop()):
            copy_ = copy.deepcopy(batch)
            alter(copy_)
            with self.assertRaises(ValueError):
                pub.checked_batch(copy_, legacy=True)
        raw = fx.reads(2)
        raw["1Y"].update(historyPendingTradingDates=["2025-03-03"])
        self.main = pub.assemble("AAPL", self.main, raw, fx.at(3))
        masked = self.collect()
        masked["AAPL.w1.json"]["window"] = batch["AAPL.w1.json"]["window"]
        with self.assertRaises(ValueError):
            pub.checked_batch(masked)

    def test_all_29_symbols_share_one_calendar_and_three_week_queries(self):
        files = {s+".json": s for s in pub.history.SYMBOLS}
        with patch.object(pub, "FILES", files):
            mains = {}
            for name, symbol in files.items():
                main = copy.deepcopy(self.main)
                main["symbol"] = symbol
                for h in main["windows"].values():
                    h["symbol"] = symbol
                mains[name] = main
            get = Mock(side_effect=source)
            data = pub.add_pages(mains, {}, get)
            self.assertEqual(len(data), 116)
            self.assertEqual(get.call_count, 4)
            self.assertEqual(set(get.call_args.kwargs["symbols"].split(",")), set(files.values()))
            self.assertEqual(set(data), set(pub.all_files()))
            self.assertEqual(len({p["generatedAt"] for p in data.values()}), 1)


class QuarterHistory(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(pub.extended, "client", side_effect=AssertionError("offline test")))
        self.enterContext(patch.object(pub, "now", return_value=dt.datetime.fromisoformat("2025-12-20T02:00:00Z")))
        self.assertEqual(week.PAGES, tuple(range(1, 13)))
        self.files = pub.FILES
        self.enterContext(patch.object(pub, "FILES", ONE))
        main = pub.assemble("AAPL", {}, fx.reads(0), fx.at(1))
        main["generatedAt"] = "2025-12-19T22:00:00.000000Z"
        start = dt.datetime(2025, 12, 13, tzinfo=NY)
        sessions = {d: (dt.datetime.combine(d, dt.time(9, 30), NY), dt.datetime.combine(d, dt.time(16), NY))
                    for d in (dt.date(2025, 12, n) for n in range(15, 20))}
        main["windows"]["1W"] = week.project(pub.history, main, start, sessions, [tick(d) for d in sessions],
                                              main["generatedAt"])
        self.main = main

    def mains(self):
        out = {}
        for name, symbol in pub.FILES.items():
            main = copy.deepcopy(self.main)
            main["symbol"] = symbol
            for h in main["windows"].values():
                h["symbol"] = symbol
            out[name] = main
        return out

    def test_twelve_complete_weeks_across_dst_and_thanksgiving(self):
        def full(kind, **params):
            result = source(kind, **params)
            if kind == "bars":
                bars = result["bars"]["AAPL"]
                days = [dt.date.fromisoformat(row["t"][:10]) for row in bars]
                bars[:] = [tick(day, m // 60, m % 60) for day in days
                           for m in range(570, 780 if str(day) == "2025-11-28" else 960, 5)]
            return result

        data = pub.add_pages(self.mains(), {}, full)
        windows = [data[f"AAPL.w{n}.json"]["window"] for n in week.PAGES]
        self.assertEqual([len(w["bars"]) for w in windows], [390, 390, 276] + [390] * 9)
        self.assertEqual(windows[2]["bars"][-1]["time"], "2025-11-28T17:55:00.000000Z")
        self.assertEqual(windows[5]["bars"][0]["time"], "2025-11-03T14:30:00.000000Z")
        self.assertEqual(windows[6]["bars"][-1]["time"], "2025-10-31T19:55:00.000000Z")
        self.assertEqual(windows[-1]["bars"][0]["time"], "2025-09-22T13:30:00.000000Z")
        self.assertTrue(all(not window["sparse"] for window in windows))
        ordered = [bar["time"] for window in reversed(windows) for bar in window["bars"]]
        self.assertEqual(ordered, sorted(set(ordered)))
        self.assertEqual(len(ordered), 4566)

    def test_real_tree_shapes_migrate_only_complete_legacy_batches(self):
        with patch.object(pub, "FILES", self.files):
            mains = self.mains()
            with patch.object(week, "PAGES", week.LEGACY_PAGES), \
                    patch.object(pub, "now", return_value=dt.datetime.fromisoformat("2025-12-20T01:00:00Z")):
                old = pub.add_pages(mains, {}, source)
            self.assertEqual((len(mains), len(old)), (29, 116))
            for tree in (mains, old):
                raw = [json.dumps(row).encode() for row in tree.values()]
                listing = b"".join(f"100644 blob fake{i} {len(raw[i])}\t{name}\x00".encode()
                                   for i, name in enumerate(tree))
                with patch.object(pub, "git", side_effect=[listing, *raw]):
                    prior = pub.read_tree("old")
                self.assertEqual(prior, tree)
                with self.assertRaises(ValueError):
                    pub.checked_batch(prior)
                get = Mock(side_effect=source)
                fresh = pub.add_pages({name: prior[name] for name in mains}, prior, get)
                self.assertEqual(get.call_count, 13)
                self.assertEqual(set(fresh), set(pub.all_files()))
                self.assertEqual(len(fresh), 377)
                self.assertEqual(len({row["generatedAt"] for row in fresh.values()}), 1)
                for name, symbol in self.files.items():
                    self.assertEqual(fresh[name]["windows"], prior[name]["windows"])
                    self.assertTrue(fresh[f"{symbol}.w12.json"]["window"]["bars"])
            for malformed in ({**old, "AAPL.w4.json": fresh["AAPL.w4.json"]},
                              {**fresh, "AAPL.w13.json": {}}, {**fresh, "AAPL.w01.json": {}},
                              {k: v for k, v in fresh.items() if k != "AAPL.w10.json"}):
                with self.assertRaises(ValueError):
                    pub.checked_batch(malformed, legacy=True)
            mixed = {**fresh, **{k: v for k, v in old.items() if k.startswith("AAPL.")}}
            with self.assertRaises(ValueError):
                pub.checked_batch(mixed, legacy=True)
            for key in ("AAPL.w3.json", "AAPL.w12.json"):
                tree = old if key in old else fresh
                with self.assertRaises(ValueError):
                    pub.checked_batch({**tree, key: {**tree[key], "window": {"unauthorized": True}}}, legacy=True)

    def test_no_data_stops_one_symbol_and_budget_exhaustion_stops_only_older_pages(self):
        def missing(kind, **params):
            result = source(kind, **params)
            if kind == "bars" and params["end"].startswith("2025-11-21"):
                result["bars"].pop("AAPL")
            return result

        get = Mock(side_effect=missing)
        with patch.object(pub, "FILES", {**ONE, "TSLA.json": "TSLA"}):
            data = pub.add_pages(self.mains(), {}, get)
        self.assertTrue(data["AAPL.w3.json"]["window"])
        self.assertTrue(all(data[f"AAPL.w{n}.json"]["window"] is None for n in week.PAGES if n > 3))
        self.assertTrue(data["TSLA.w12.json"]["window"])
        self.assertTrue(all(call.kwargs["symbols"] == "TSLA" for call in get.call_args_list[5:]))
        for guard in (patch.object(week, "MAX_REQUESTS", 4),
                      patch.object(week.time, "monotonic", side_effect=[0, 1, 2, 3, 4, week.MAX_SECONDS])):
            with guard:
                get = Mock(side_effect=source)
                stopped = pub.add_pages(self.mains(), {}, get)
                self.assertEqual(get.call_count, 4)
                self.assertTrue(stopped["AAPL.w3.json"]["window"])
                self.assertIsNone(stopped["AAPL.w4.json"]["window"])
                self.assertIsNone(stopped["AAPL.w12.json"]["window"])

    def test_last_page_withdrawal_and_reviewed_calendar_floor(self):
        main = self.mains()
        main["AAPL.json"]["affectedAt"] = {"2025-09-22": self.main["generatedAt"]}
        batch = pub.add_pages(main, {}, source)
        last = batch["AAPL.w12.json"]["window"]
        self.assertEqual(last["historyAffectedTradingDates"], ["2025-09-22"])
        self.assertEqual(len(last["bars"]), 4)
        self.assertEqual(last["regularBarEvidence"]["verifiedTimes"], [r["time"] for r in last["bars"]])

        def denied(kind, **params):
            if kind == "bars" and params["end"].startswith("2025-09-26"):
                raise pub.extended.Denied()
            return source(kind, **params)

        blocked = pub.add_pages(main, {}, denied)
        self.assertTrue(blocked["AAPL.json"]["windows"]["1W"])
        self.assertTrue(all(blocked[f"AAPL.w{n}.json"]["window"] is None for n in week.PAGES))
        early = pub.assemble("AAPL", {}, fx.reads(0), fx.at(1))
        start, sessions = week.dates(pub.history, source, dt.date(2021, 3, 15))[0]
        early["windows"]["1W"] = week.project(pub.history, early, start, sessions, [tick(d) for d in sessions],
                                                 fx.at(0))
        limited = pub.add_pages({"AAPL.json": early}, {}, source)
        self.assertEqual(limited["AAPL.w8.json"]["window"]["tradingDate"], "2021-01-08")
        self.assertTrue(all(limited[f"AAPL.w{n}.json"]["window"] is None for n in (9, 10, 11, 12)))


if __name__ == "__main__":
    unittest.main()
