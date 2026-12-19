"""Offline public IEX history projection and readback tests."""
import copy
import datetime as dt
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("export_stock_history", ROOT / "scripts/export-stock-history.py")
history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history)
SYMBOL = "AAPL"
END = "2025-03-10T13:45:00Z"
SEEN = "2025-03-10T13:45:00.000001Z"
NOW = "2025-03-10T13:45:00.000002Z"
MONDAY = "2025-03-10"
FRIDAY = "2025-03-07"
SLOTS = ["2025-03-07T20:55:00Z", "2025-03-10T13:30:00Z",
         "2025-03-10T13:35:00Z", "2025-03-10T13:40:00Z"]


def midnight(day):
    local = dt.datetime.fromisoformat(day).replace(tzinfo=history.NY)
    return local.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")


def bar(time):
    return dict(time=time, open=11, high=13, low=10, close=12, volume=123)


def sample(grain):
    start = "2016-01-01"
    if grain != "ALL":
        days = {"1W": 6, "1Y": 366, "5Y": 1827}[grain]
        start = str(dt.date.fromisoformat(MONDAY) - dt.timedelta(days=days))
    raw = dict(symbol=SYMBOL, source="alpaca", feed="iex", adjustment="raw", range=grain,
               timeframe=history.FRAMES[grain], sessionFilter="provider_bar", tradingDate=None,
               requestedStart=midnight(start), requestedEnd=END, fetchedThrough=END, asOf=SEEN,
               coverageStatus="provider", refreshError=None, isCached=False, isPartial=False,
               historyIntegrityPending=False, historyIntegrityAt=None, historyAffectedTradingDates=[],
               historyPendingTradingDates=[], sparse=False, postCloseReconciled=False)
    if grain == "1W":
        # Friday and Monday are on opposite sides of the spring DST change.
        sessions = [dict(tradingDate=FRIDAY, opensAt="2025-03-07T14:30:00Z", closesAt="2025-03-07T21:00:00Z"),
                    dict(tradingDate=MONDAY, opensAt=SLOTS[1], closesAt="2025-03-10T20:00:00Z")]
        raw.update(sessionFilter="regular", tradingDate=MONDAY, bars=[bar(t) for t in SLOTS],
                   regularCalendar=dict(timeZone="America/New_York", sessions=sessions),
                   regularBarEvidence=dict(asOf=SEEN, verifiedTimes=SLOTS.copy(), conflictingTimes=[]))
    else:
        dates = {"1Y": ["2025-03-06", FRIDAY, MONDAY],
                 "5Y": ["2025-02-24", "2025-03-03", MONDAY],
                 "ALL": ["2025-01-01", "2025-02-01", "2025-03-01"]}[grain]
        raw["bars"] = [bar(midnight(day)) for day in dates]
        if grain == "1Y":
            raw["dailyObservedAfterNyDay"] = {midnight(day): SEEN for day in dates[:2]}
    return raw


def payload():
    return dict(version=1, symbol=SYMBOL, generatedAt=NOW,
                windows={k: history.project(sample(k), SYMBOL, k) for k in history.WINDOWS})


class ExportStockHistory(unittest.TestCase):
    def cycle(self, prior, raw, generated):
        chosen = {k: (prior.get("windows", {}).get(k) if raw.get(k) is None
                      else history.project(raw[k], SYMBOL, k)) for k in history.WINDOWS}
        windows, cutoffs = history.reconcile(chosen, raw, prior, generated, SYMBOL)
        doc = dict(version=1, symbol=SYMBOL, generatedAt=generated, windows=windows)
        if cutoffs:
            doc["affectedAt"] = cutoffs
        return history.checked(json.loads(json.dumps(doc)), SYMBOL)

    @staticmethod
    def reads(seen):
        raw = {k: sample(k) for k in history.WINDOWS}
        for window in raw.values():
            window["asOf"] = seen
        raw["1W"]["regularBarEvidence"]["asOf"] = seen
        raw["1Y"]["dailyObservedAfterNyDay"] = dict.fromkeys(raw["1Y"]["dailyObservedAfterNyDay"], seen)
        return raw

    def test_only_fixed_symbols_and_windows_reach_loopback(self):
        with patch.object(history.feed, "read_api", side_effect=[None, {}, {"range": "1W"}]) as reader:
            for symbol, grain in (("X", "1W"), ("AAPL/../", "1Y"), ("AAPL", "1D"), ("AAPL", "1W&feed=sip")):
                with self.assertRaises(ValueError):
                    history.read_window(symbol, grain)
            reader.assert_not_called()
            self.assertIsNone(history.read_window(SYMBOL, "ALL"))
            self.assertEqual(history.read_window(SYMBOL, "5Y"), {})
            self.assertEqual(history.read_window(SYMBOL, "1W"), {"range": "1W"})
            reader.assert_called_with("stocks/AAPL/bars?range=1W")
        self.assertIs(history.SYMBOLS, history.feed.SYMBOLS)
        self.assertGreaterEqual(history.MAX_BYTES, 400 * 1024)

    def test_only_whitelisted_fields_survive_projection(self):
        for grain in history.WINDOWS:
            raw = sample(grain)
            clean = history.project(raw, SYMBOL, grain)
            self.assertIsNotNone(clean)
            objects = [raw, raw["bars"][0]]
            if grain == "1W":
                objects += [raw["regularCalendar"], raw["regularCalendar"]["sessions"][0],
                            raw["regularBarEvidence"]]
            if grain == "1Y":
                objects += [raw["dailyObservedAfterNyDay"]]
            for item in objects:
                item["note"] = {"private": "secret"}
            self.assertEqual(history.project(raw, SYMBOL, grain), clean)
            self.assertEqual(history.project(clean, SYMBOL, grain), clean)
            self.assertNotIn("private", json.dumps(clean))

    def test_untrusted_source_pending_and_malformed_windows_fail_closed(self):
        changes = (dict(feed="sip"), dict(adjustment="all"), dict(source="other"), dict(symbol="NVDA"),
                   dict(timeframe="1Min"), dict(sessionFilter="extended"), dict(coverageStatus="stale"),
                   dict(refreshError="unavailable"), dict(historyIntegrityPending=True),
                   dict(historyPendingTradingDates=[FRIDAY]), dict(displayMaskedDays=[MONDAY]),
                   dict(isPartial=True), dict(isCached=0), dict(historyIntegrityAt=NOW), dict(invalidateQuote=True),
                   dict(historyAffectedTradingDates=["private"]), dict(requestedStart=midnight(MONDAY)),
                   dict(requestedEnd=midnight(FRIDAY)), dict(fetchedThrough=NOW), dict(isMock=True),
                   dict(asOf="2099-12-31T23:59:59Z"), dict(asOf="2025-03-10T13:45:00.0000001Z"))
        for grain in history.WINDOWS:
            for change in changes:
                with self.subTest(grain=grain, change=change):
                    self.assertIsNone(history.project({**sample(grain), **change}, SYMBOL, grain))
            for unavailable in (None, {}, [], True):
                self.assertIsNone(history.project(unavailable, SYMBOL, grain))

    def test_rejects_invalid_prices_volumes_and_timeline(self):
        for grain in history.WINDOWS:
            for change in (dict(volume=True), dict(volume=0.01), dict(volume=2**53), dict(low=12),
                           dict(high=11), dict(close=float("nan")), dict(open=float("inf")), dict(low=0),
                           dict(S="NVDA"), dict(x="P"), dict(feed="sip"), dict(provisional=True),
                           dict(inProgress=True), dict(tradeUpdate="canceled"), dict(invalidateQuote=True),
                           dict(time=END), dict(time="2025-03-03T05:00:00.000001Z")):
                raw = sample(grain)
                raw["bars"][0].update(change)
                with self.subTest(grain=grain, change=change):
                    self.assertIsNone(history.project(raw, SYMBOL, grain))
            raw = sample(grain)
            raw["bars"].append(raw["bars"][-1].copy())
            self.assertIsNone(history.project(raw, SYMBOL, grain))

    def test_week_calendar_is_authoritative_and_supports_early_close(self):
        raw = sample("1W")
        raw["regularCalendar"]["sessions"][0]["closesAt"] = "2025-03-07T18:00:00Z"
        self.assertIsNone(history.project(raw, SYMBOL, "1W"))
        raw["bars"][0]["time"] = raw["regularBarEvidence"]["verifiedTimes"][0] = "2025-03-07T17:55:00Z"
        self.assertEqual(history.project(raw, SYMBOL, "1W"), raw)
        raw["bars"][0]["time"] = raw["regularBarEvidence"]["verifiedTimes"][0] = "2025-03-07T17:54:00Z"
        self.assertIsNone(history.project(raw, SYMBOL, "1W"))
        for key in ("regularCalendar", "regularBarEvidence"):
            raw = sample("1W")
            raw.update(coverageStatus="cached", isCached=True)
            self.assertEqual(history.project(raw, SYMBOL, "1W"), raw)
            del raw[key]
            self.assertIsNone(history.project(raw, SYMBOL, "1W"))

    def test_week_strips_unproven_conflicted_and_not_yet_closed_bars(self):
        raw = sample("1W")
        raw["regularBarEvidence"].update(verifiedTimes=[SLOTS[0], SLOTS[3]], conflictingTimes=[SLOTS[1]])
        raw["fetchedThrough"] = "2025-03-10T13:44:59.999999Z"
        result = history.project(raw, SYMBOL, "1W")
        self.assertEqual(result["bars"], [bar(SLOTS[0])])
        self.assertEqual(result["regularBarEvidence"],
                         dict(asOf=SEEN, verifiedTimes=SLOTS[:1], conflictingTimes=[]))
        self.assertTrue(result["sparse"])
        self.assertEqual(history.project(result, SYMBOL, "1W"), result)
        raw["fetchedThrough"] = END
        self.assertEqual(history.project(raw, SYMBOL, "1W")["bars"], [bar(SLOTS[0]), bar(SLOTS[3])])
        raw["asOf"] = raw["regularBarEvidence"]["asOf"] = "2025-03-10T13:44:59.999999Z"
        self.assertEqual(history.project(raw, SYMBOL, "1W")["bars"], [bar(SLOTS[0])])

    def test_week_evidence_must_be_bound_to_this_read(self):
        for change in (dict(asOf=END), dict(verifiedTimes=[]), dict(verifiedTimes=SLOTS[::-1]),
                       dict(conflictingTimes=SLOTS[:1]), dict(conflictingTimes=[END]),
                       dict(verifiedTimes=[SLOTS[0]] * 2), dict(verifiedTimes=[midnight(FRIDAY)])):
            raw = sample("1W")
            raw["regularBarEvidence"].update(change)
            self.assertIsNone(history.project(raw, SYMBOL, "1W"))

    def test_day_needs_exact_row_proof_after_new_york_midnight(self):
        raw = sample("1Y")
        proof = raw["dailyObservedAfterNyDay"]
        proof[midnight(MONDAY)] = SEEN
        proof[midnight(FRIDAY)] = "2025-03-08T04:59:59.999999Z"
        out = history.project(raw, SYMBOL, "1Y")
        self.assertEqual(out["bars"], raw["bars"][:1])
        self.assertEqual(out["dailyObservedAfterNyDay"], {midnight("2025-03-06"): SEEN})
        proof[midnight(FRIDAY)] = "2025-03-08T05:00:00Z"
        self.assertEqual(history.project(raw, SYMBOL, "1Y")["bars"], raw["bars"][:2])
        proof[midnight(FRIDAY)] = NOW
        self.assertEqual(history.project(raw, SYMBOL, "1Y")["bars"], raw["bars"][:1])
        del raw["dailyObservedAfterNyDay"]
        self.assertIsNone(history.project(raw, SYMBOL, "1Y"))

    def test_completed_provider_buckets_depend_on_local_date_and_coverage(self):
        for grain, boundary, before in (("5Y", "2025-03-10T04:00:00Z", "2025-03-10T03:59:59.999999Z"),
                                        ("ALL", "2025-03-01T05:00:00Z", "2025-03-01T04:59:59.999999Z")):
            raw = sample(grain)
            raw["fetchedThrough"] = boundary
            self.assertEqual(history.project(raw, SYMBOL, grain)["bars"], raw["bars"][:2])
            raw["fetchedThrough"] = before
            self.assertEqual(history.project(raw, SYMBOL, grain)["bars"], raw["bars"][:1])
            raw.update(fetchedThrough=boundary, asOf=before, isCached=True, coverageStatus="cached")
            self.assertEqual(history.project(raw, SYMBOL, grain)["bars"], raw["bars"][:1])
        for grain, wrong in (("5Y", midnight("2025-02-25")), ("ALL", midnight("2025-01-02")),
                             ("1Y", "2025-03-06T04:00:00Z")):
            raw = sample(grain)
            raw["bars"][0]["time"] = wrong
            self.assertIsNone(history.project(raw, SYMBOL, grain))

    def test_affected_dates_hide_the_whole_impacted_bucket_only(self):
        for grain, affected in (("1W", MONDAY), ("1Y", FRIDAY), ("5Y", FRIDAY), ("ALL", "2025-02-28")):
            raw = sample(grain)
            raw.update(historyAffectedTradingDates=[affected], historyIntegrityAt=END)
            out = history.project(raw, SYMBOL, grain)
            self.assertEqual(out["bars"], raw["bars"][:1])
            self.assertEqual(out["historyAffectedTradingDates"], [affected])
            self.assertEqual(history.project(out, SYMBOL, grain), out)

    def test_later_notice_filters_successful_and_reused_windows_without_mutation(self):
        clean = payload()
        prior = clean["windows"]
        for pending in (True, False):
            for reused in (True, False):
                raw = {k: sample(k) for k in history.WINDOWS}
                if reused:
                    raw["1W"] = None
                if pending:
                    raw["1Y"].update(historyPendingTradingDates=[FRIDAY], historyIntegrityPending=True,
                                     isPartial=True, refreshError="history_trade_reverification_pending")
                else:
                    raw["1Y"].update(historyAffectedTradingDates=[FRIDAY], historyIntegrityAt=END)
                windows = {k: prior[k] if r is None else history.project(r, SYMBOL, k) for k, r in raw.items()}
                result = history.apply_notices(windows, raw, prior)
                self.assertEqual(result["1W"]["regularBarEvidence"]["verifiedTimes"], SLOTS[1:])
                self.assertEqual(result["1W"]["bars"], prior["1W"]["bars"][1:])
                self.assertEqual(result["5Y"]["bars"], prior["5Y"]["bars"][:1])
                self.assertEqual(result["ALL"]["bars"], prior["ALL"]["bars"])
                if pending:
                    self.assertIsNone(result["1Y"])
                else:
                    self.assertEqual(result["1Y"]["bars"], prior["1Y"]["bars"][:1])
                    self.assertEqual(result["1Y"]["dailyObservedAfterNyDay"], {midnight("2025-03-06"): SEEN})
                for key, window in result.items():
                    if window:
                        self.assertEqual(window["historyAffectedTradingDates"], [FRIDAY])
                        self.assertEqual(window["asOf"], prior[key]["asOf"])
                packet = dict(clean, windows=result)
                self.assertEqual(history.checked(packet, SYMBOL), packet)
                self.assertEqual(clean, payload())

    def test_cross_window_union_scopes_dates_and_rejects_partial_replay(self):
        clean = payload()
        days = ["2025-02-28", FRIDAY]
        raw = {"1W": dict(historyPendingTradingDates=[FRIDAY]),
               "1Y": dict(historyAffectedTradingDates=[days[0]])}
        result = history.apply_notices(clean["windows"], raw)
        self.assertEqual(result["1W"]["historyAffectedTradingDates"], [FRIDAY])
        self.assertEqual(result["1Y"]["historyAffectedTradingDates"], days)
        self.assertEqual(result["1Y"]["dailyObservedAfterNyDay"], {midnight("2025-03-06"): SEEN})
        self.assertIsNone(result["5Y"])
        self.assertEqual(result["ALL"]["bars"], clean["windows"]["ALL"]["bars"][:1])
        doc = dict(clean, windows=result, withdrawnAt={"5Y": NOW})
        self.assertEqual(history.checked(doc, SYMBOL), doc)
        for key in history.WINDOWS:
            tampered = copy.deepcopy(doc)
            tampered["windows"][key] = clean["windows"][key]
            tampered.pop("withdrawnAt")
            with self.assertRaises(ValueError):
                history.checked(tampered, SYMBOL)

    def test_old_affected_day_requires_new_read_before_restoration(self):
        clean = payload()["windows"]
        redacted = history.apply_notices(clean, {"1Y": dict(historyPendingTradingDates=[FRIDAY])})
        raw = {k: sample(k) for k in history.WINDOWS}
        self.assertEqual(history.apply_notices(clean, raw, redacted), redacted)
        for r in raw.values():
            r["asOf"] = NOW
        raw["1W"]["regularBarEvidence"]["asOf"] = NOW
        raw["1Y"]["dailyObservedAfterNyDay"][midnight(FRIDAY)] = NOW
        fresh = {k: history.project(r, SYMBOL, k) for k, r in raw.items()}
        self.assertEqual(history.apply_notices(fresh, raw, redacted), fresh)
        raw["1Y"] = None
        filtered = history.apply_notices(fresh, raw, redacted)
        self.assertEqual(filtered["1W"]["bars"], redacted["1W"]["bars"])
        self.assertEqual(filtered["1Y"]["bars"], redacted["1Y"]["bars"])

    def test_reused_prior_clock_is_not_a_post_notice_observation(self):
        clean = payload()["windows"]
        redacted = history.apply_notices(clean, {"1Y": dict(historyPendingTradingDates=[FRIDAY])})
        notice = "2025-03-10T13:46:00.000002Z"
        later = "2025-03-10T13:46:00.000003Z"
        for seen, proof, restore in ((NOW, NOW, False), (notice, notice, False),
                                     (later, NOW, False), (later, later, True)):
            raw = {k: sample(k) for k in history.WINDOWS}
            for window in raw.values():
                window["asOf"] = seen
            raw["1W"]["regularBarEvidence"]["asOf"] = seen
            raw["1Y"]["dailyObservedAfterNyDay"][midnight(FRIDAY)] = proof
            fresh = {k: history.project(r, SYMBOL, k) for k, r in raw.items()}
            result = history.apply_notices(fresh, raw, redacted, notice)
            self.assertEqual(result["1W"]["bars"], (fresh if restore else redacted)["1W"]["bars"])
            self.assertEqual(result["1Y"]["bars"], (fresh if restore else redacted)["1Y"]["bars"])
            self.assertEqual(result["1Y"]["asOf"], seen)

    def test_global_or_undated_notice_hides_all_but_never_crosses_symbols(self):
        windows = payload()["windows"]
        for notice in (dict(historyIntegrityPending=True), dict(historyIntegrityAt=NOW),
                       dict(invalidateQuote=True), dict(error="trade_canceled"),
                       dict(refreshError="history_original_minute_unverified"),
                       dict(displayMaskAll=True, historyAffectedTradingDates=[FRIDAY]),
                       dict(historyAffectedTradingDates=["garbage"]), dict(historyPendingTradingDates=FRIDAY)):
            self.assertEqual(history.apply_notices(windows, {"1Y": notice}), dict.fromkeys(history.WINDOWS))
            self.assertEqual(history.apply_notices(windows, {"1Y": dict(notice, symbol="NVDA")}), windows)
        self.assertEqual(history.apply_notices(windows, {"1Y": None, "ALL": {}}), windows)
        blocked = self.cycle(payload(), {"1Y": dict(displayMaskAll=True, historyPendingTradingDates=[FRIDAY])}, NOW)
        self.assertEqual(blocked["affectedAt"], {FRIDAY: NOW})
        self.assertFalse(any(blocked["windows"].values()))

    def test_optional_withdrawal_clock_only_describes_empty_windows(self):
        packet = payload()
        packet["windows"].update({"1W": None, "ALL": None})
        self.assertEqual(history.checked(packet, SYMBOL), packet)
        good = {"1W": SEEN, "ALL": NOW}
        packet["withdrawnAt"] = good
        self.assertEqual(history.checked(packet, SYMBOL), packet)
        for invalid in (None, [], {}, {"ALL": NOW}, {**good, "1Y": NOW}, {**good, "1D": NOW},
                        {**good, "ALL": True}, {**good, "ALL": "2025-03-10T13:45:00.000003Z"},
                        {**good, "ALL": "2025-03-10T13:45:00+00:00"}):
            with self.assertRaises(ValueError):
                history.checked(dict(packet, withdrawnAt=invalid), SYMBOL)

    def test_dates_survive_empty_windows_and_explicit_repeats_advance_only_that_date(self):
        first, second = "2025-03-10T13:46:00.000001Z", "2025-03-10T13:47:00.000001Z"
        third, fourth = "2025-03-10T13:48:00.000001Z", "2025-03-10T13:49:00.000001Z"
        day = "2025-03-06"
        doc = payload()
        for alert, when in ((day, first), (FRIDAY, second), (FRIDAY, third)):
            raw = {k: dict(historyIntegrityPending=True, historyPendingTradingDates=[alert])
                   for k in history.WINDOWS}
            doc = self.cycle(doc, raw, when)
            self.assertEqual(doc["windows"], dict.fromkeys(history.WINDOWS))
            self.assertEqual(doc["affectedAt"][alert], when)
        replay = self.cycle(doc, {}, fourth)
        self.assertEqual(replay["affectedAt"], {day: first, FRIDAY: third})
        # Earlier observation restores the first day, but not the second.
        raw = self.reads(fourth)
        raw["1Y"]["dailyObservedAfterNyDay"] = dict.fromkeys(raw["1Y"]["dailyObservedAfterNyDay"], second)
        partial = self.cycle(replay, raw, fourth)
        self.assertEqual(partial["affectedAt"], {FRIDAY: third})
        self.assertEqual(partial["windows"]["1Y"]["dailyObservedAfterNyDay"], {midnight(day): second})
        self.assertEqual(partial["windows"]["1W"]["regularBarEvidence"]["verifiedTimes"], SLOTS[1:])
        self.assertEqual(self.cycle(partial, {}, fourth)["affectedAt"], {FRIDAY: third})
        recovered = self.cycle(partial, self.reads(fourth), fourth)
        self.assertNotIn("affectedAt", recovered)
        self.assertEqual(recovered["windows"]["1W"]["bars"], payload()["windows"]["1W"]["bars"])

    def test_empty_daily_window_does_not_erase_row_cutoff(self):
        notice = "2025-03-10T13:46:00.000002Z"
        later = "2025-03-10T13:48:00.000002Z"
        doc = self.cycle(payload(), {"1Y": dict(historyPendingTradingDates=[FRIDAY])}, notice)
        self.assertIsNone(doc["windows"]["1Y"])
        self.assertEqual(doc["affectedAt"], {FRIDAY: notice})
        other_update = self.cycle(doc, {"ALL": self.reads(later)["ALL"]}, later)
        self.assertEqual(other_update["affectedAt"], {FRIDAY: notice})
        for micro in (1, 2, 3):
            raw = self.reads(later)
            when = f"2025-03-10T13:46:00.{micro:06d}Z"
            raw["1Y"]["dailyObservedAfterNyDay"][midnight(FRIDAY)] = when
            doc = self.cycle(other_update, raw, later)
            self.assertEqual("affectedAt" in doc, micro <= 2)
            self.assertEqual(len(doc["windows"]["1Y"]["bars"]), 2 if micro > 2 else 1)
            self.assertEqual(len(doc["windows"]["1W"]["bars"]), 4 if micro > 2 else 3)

    def test_strict_date_ledger_and_checked_cross_window_rejection(self):
        doc = payload()
        empty = dict(doc, windows=dict.fromkeys(history.WINDOWS))
        good = dict(empty, affectedAt={FRIDAY: NOW})
        self.assertEqual(history.checked(good, SYMBOL), good)
        with self.assertRaises(ValueError):
            history.checked(dict(doc, affectedAt={FRIDAY: NOW}), SYMBOL)
        days = {str(dt.date(2021, 1, 1) + dt.timedelta(days=i)): NOW for i in range(721)}
        for invalid in (days, None, {}, [], {FRIDAY: True}, {"2025-02-29": NOW}, {"private": NOW},
                        {FRIDAY: END}, {FRIDAY: "2025-03-10T13:45:00.000003Z"},
                        {FRIDAY: "2025-03-10T13:45:00.000002+00:00"}):
            with self.assertRaises(ValueError):
                history.checked(dict(empty, affectedAt=invalid), SYMBOL)
        foreign = {"1Y": dict(symbol="NVDA", historyPendingTradingDates=[FRIDAY])}
        self.assertNotIn("affectedAt", self.cycle(doc, foreign, NOW))

    def test_readback_rejects_nested_extras_changed_types_and_unfinished_rows(self):
        clean = payload()
        self.assertEqual(history.checked(json.loads(json.dumps(clean)), SYMBOL), clean)
        for path, value in (
            (("version",), True), (("generatedAt",), END), (("symbol",), "NVDA"), (("extra",), 1),
            (("windows", "1D"), None), (("windows", "1W", "regularBarEvidence", "note"), "private"),
            (("windows", "5Y", "bars", 0, "volume"), 123.0),
            (("windows", "1W", "isCached"), 0), (("windows", "1Y", "bars", 0, "open"), float("nan")),
            (("windows", "1Y", "dailyObservedAfterNyDay", "extra"), "private"),
            (("windows", "ALL", "bars"), sample("ALL")["bars"]),
            (("windows", "1W", "regularBarEvidence", "verifiedTimes"), SLOTS[:2]),
        ):
            doc = copy.deepcopy(clean)
            target = doc
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path), self.assertRaises(ValueError):
                history.checked(doc, SYMBOL)
        with patch.object(history, "MAX_BYTES", 16), self.assertRaises(ValueError):
            history.checked(clean, SYMBOL)
        clean["windows"] = dict.fromkeys(history.WINDOWS)
        self.assertEqual(history.checked(clean, SYMBOL), clean)
        del clean["windows"]["1W"]
        with self.assertRaises(ValueError):
            history.checked(clean, SYMBOL)


if __name__ == "__main__":
    unittest.main()
