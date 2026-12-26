"""Exercise the history publisher using local fixtures, never the service or a remote."""
import copy
import datetime as dt
from email.message import Message
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


pub = load(ROOT / "scripts/publish-stock-history.py")
fx = load(ROOT / "tests/test_export_stock_history.py")
WINDOWS = pub.history.WINDOWS


def at(n):
    return f"2025-03-10T13:{45+n:02}:00.000002Z"


def reads(n):
    rows = {k: fx.sample(k) for k in WINDOWS}
    for h in rows.values():
        h["asOf"] = at(n)
    rows["1W"]["regularBarEvidence"]["asOf"] = at(n)
    for t in rows["1Y"]["dailyObservedAfterNyDay"]:
        rows["1Y"]["dailyObservedAfterNyDay"][t] = at(n)
    return rows


def failed_window(grain, reason, symbol="AAPL"):
    row = reads(2)[grain]
    row.update(symbol=symbol, coverageStatus="cached_on_error", refreshError=reason,
               isCached=True, isPartial=True)
    for field in ("regularCalendar", "regularBarEvidence", "dailyObservedAfterNyDay"):
        row.pop(field, None)
    return row


class Publisher(unittest.TestCase):
    def test_history_timeout_and_throttle_are_narrowly_scoped(self):
        for status, error, retry in ((503, "history_timeout", True), (429, "provider_rate_limit", True),
                                     (503, "provider_auth", False), (503, "feed_not_entitled", False),
                                     (503, "other", False), (403, "history_timeout", False)):
            with self.subTest(status=status, error=error), patch.object(pub.feed.http.client, "HTTPConnection") as conn:
                response = conn.return_value.getresponse.return_value
                response.status = status
                response.headers = Message()
                response.headers["Content-Type"] = "application/json"
                response.read.return_value = json.dumps(dict(error=error)).encode()
                for grain in WINDOWS:
                    self.assertEqual(pub.history.read_window("AAPL", grain), None if retry else {})
                if error == "history_timeout":
                    self.assertEqual(pub.feed.read_api("quotes?symbols=AAPL"), {})
                    self.assertEqual(pub.feed.read_api("stocks/AAPL/bars?range=1D"), {})
                if status == 503:
                    response.read.return_value = json.dumps(dict(error=error, displayMaskAll=True)).encode()
                    item = pub.history.read_window("AAPL", "1W")
                    self.assertFalse(pub.history.retryable(item, "AAPL", "1W"))
                    self.assertIsNone(pub.history._notice_days(item))
                    self.assertIsNone(pub.history.project(item, "AAPL", "1W"))

    def test_failed_cache_refresh_keeps_only_prior_and_never_undoes_withdrawal(self):
        original = pub.assemble("AAPL", {}, reads(0), at(1))
        for grain in WINDOWS:
            for reason in ("history_timeout", "provider_rate_limit", "provider_unavailable", "connection_limit"):
                cache = failed_window(grain, reason)
                cache["bars"][0].update(close=10)
                raw = {**reads(2), grain: cache}
                mixed = pub.assemble("AAPL", original, raw, at(3))
                self.assertEqual(mixed["windows"][grain], original["windows"][grain])
                self.assertNotIn("withdrawnAt", mixed)
                self.assertIsNone(pub.assemble("AAPL", {}, raw, at(3))["windows"][grain])
                revoked = pub.assemble("AAPL", original, {**reads(2), grain: {}}, at(3))
                retry = pub.assemble("AAPL", revoked, raw, at(4))
                self.assertIsNone(retry["windows"][grain])
                self.assertEqual(retry["withdrawnAt"], {grain: at(3)})

    def test_calendar_failure_only_preserves_prior_week_and_never_admits_error_payload(self):
        original = pub.assemble("AAPL", {}, reads(0), at(1))
        for reason in ("provider_rate_limit", "provider_unavailable", "calendar_unavailable", "calendar_stale"):
            failed = {**failed_window("1W", reason), "coverageStatus": "stale_calendar"}
            failed["bars"][0]["close"] = 10
            raw = {**dict.fromkeys(WINDOWS), "1W": failed}
            self.assertIs(pub.assemble("AAPL", original, raw, at(3)), original)
            self.assertIsNone(pub.history.project(failed, "AAPL", "1W"))
            with patch.object(pub, "FILES", {"AAPL.json": "AAPL"}), patch.object(pub.time, "sleep"), \
                    patch.object(pub.history, "read_window", side_effect=lambda _, grain: raw[grain]):
                with self.assertRaises(ValueError):
                    pub.collect({"AAPL.json": original})
            for bad in (dict(refreshError="feed_not_entitled"), dict(refreshError="provider_auth"),
                        dict(refreshError="invalid_calendar"), dict(isPartial=False),
                        dict(feed="sip"), dict(regularBarEvidence={"conflictingTimes": [fx.SLOTS[0]]})):
                denied = pub.assemble("AAPL", original, {**raw, "1W": {**failed, **bad}}, at(3))
                self.assertIsNone(denied["windows"]["1W"])
            blocked = pub.assemble("AAPL", original, {**raw, "1W": {**failed, "displayMaskAll": True}}, at(3))
            self.assertFalse(any(blocked["windows"].values()))
            self.assertIs(pub.assemble("AAPL", blocked, raw, at(4)), blocked)
        for reason in ("calendar_stale", "calendar_unavailable", "invalid_calendar"):
            with patch.object(pub.feed.http.client, "HTTPConnection") as conn:
                response = conn.return_value.getresponse.return_value
                response.status = 503
                response.headers = Message()
                response.headers["Content-Type"] = "application/json"
                response.read.return_value = json.dumps(dict(error=reason)).encode()
                self.assertEqual(pub.history.read_window("AAPL", "1W"), {} if reason == "invalid_calendar" else None)
                self.assertEqual(pub.history.read_window("AAPL", "1Y"), {})
                self.assertEqual(pub.feed.read_api("stocks/AAPL/bars?range=1D"), {})

    def test_denial_and_notice_take_precedence_over_timeout(self):
        original = pub.assemble("AAPL", {}, reads(0), at(1))
        failed = {grain: failed_window(grain, "history_timeout") for grain in WINDOWS}
        for metadata in (dict(refreshError="provider_auth"), dict(refreshError="feed_not_entitled"),
                         dict(error="forbidden"), dict(refreshError="unknown"), dict(feed="sip"),
                         dict(symbol="NVDA"), dict(regularBarEvidence={"conflictingTimes": [fx.SLOTS[0]]})):
            raw = {**failed, "1W": {**failed["1W"], **metadata}}
            updated = pub.assemble("AAPL", original, raw, at(3))
            self.assertIsNone(updated["windows"]["1W"])
            self.assertEqual(updated["withdrawnAt"], {"1W": at(3)})
        for signal in (dict(displayMaskAll=True), dict(invalidateQuote=True), dict(historyIntegrityPending=True)):
            raw = {**failed, "1Y": {**failed["1Y"], **signal}}
            self.assertFalse(any(pub.assemble("AAPL", original, raw, at(3))["windows"].values()))
        notice = {**failed["1Y"], "historyIntegrityPending": True, "historyPendingTradingDates": [fx.FRIDAY]}
        masked = pub.assemble("AAPL", original, {**failed, "1Y": notice}, at(3))
        self.assertEqual(masked["affectedAt"], {fx.FRIDAY: at(3)})
        self.assertNotIn(fx.SLOTS[0], masked["windows"]["1W"]["regularBarEvidence"]["verifiedTimes"])
        self.assertIs(pub.assemble("AAPL", masked, failed, at(4)), masked)

    def test_whole_cached_outage_cannot_push_or_mark_the_slot(self):
        prior = {}
        for name, symbol in pub.FILES.items():
            all_windows = reads(0)
            for w in all_windows.values():
                w["symbol"] = symbol
            prior[name] = pub.assemble(symbol, {}, all_windows, at(1))
        prior["AAPL.json"]["generatedAt"] = at(2)
        self.assertEqual(pub.checked_batch(prior, legacy=True), prior)
        batch = dict(prior)
        for name, symbol in pub.FILES.items():
            for n in pub.weekly.PAGES:
                batch[f"{symbol}.w{n}.json"] = pub.weekly.envelope(prior[name], n, None)
        with self.assertRaises(ValueError):
            pub.checked_batch(batch, legacy=True)
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "snapshot/.git").mkdir(parents=True)
            self.enterContext(patch.object(pub, "ROOT", folder))
            self.enterContext(patch.object(pub.os, "umask"))
            self.enterContext(patch.object(pub.sys, "argv", ["publisher", "--once"]))
            self.enterContext(patch.object(pub.sys, "stderr"))
            self.enterContext(patch.object(pub, "git", return_value=pub.REF.encode()))
            self.enterContext(patch.object(pub, "previous", return_value=("old", prior)))
            self.enterContext(patch.object(pub.time, "sleep", new=lambda _: None))
            add = self.enterContext(patch.object(pub, "add_pages"))
            push = self.enterContext(patch.object(pub, "push"))
            save = self.enterContext(patch.object(pub.feed, "save"))
            expected = {(symbol, grain) for symbol in pub.FILES.values() for grain in WINDOWS}
            self.assertEqual(len(expected), 29 * 4)
            # Both workers read concurrently. Mock.call_count can lose increments.
            lock = Lock()
            for reason in ("history_timeout", "provider_rate_limit", "provider_unavailable"):
                calls = []

                def read(symbol, grain):
                    with lock:
                        calls.append((symbol, grain))
                    return failed_window(grain, reason, symbol)

                with self.subTest(reason=reason), patch.object(pub.history, "read_window", new=read):
                    self.assertEqual(pub.main(), 1)
                    self.assertCountEqual(calls, expected)
            add.assert_not_called()
            push.assert_not_called()
            save.assert_not_called()
            self.assertFalse((folder / "last-run.json").exists())

    def test_schedule_uses_local_calendar(self):
        def period(t):
            return pub.slot(dt.datetime.fromisoformat(t))
        self.assertIsNone(period("2025-03-10T04:26+00:00"))
        self.assertEqual(period("2025-03-10T04:30+00:00"), "2025-03-10-0")
        self.assertEqual(period("2025-03-10T16:30+00:00"), "2025-03-10-1")
        self.assertEqual(period("2025-03-10T20:45+00:00"), "2025-03-10-2")
        self.assertEqual(period("2025-03-09T21:45+00:00"), "2025-03-09-0")

    def test_independent_withdrawals_and_recovery(self):
        for k in WINDOWS:
            original = pub.assemble("AAPL", {}, reads(0), at(1))
            revoked = pub.assemble("AAPL", original, {**reads(1), k: {}}, at(2))
            self.assertIsNone(revoked["windows"][k])
            self.assertEqual(revoked["withdrawnAt"], {k: at(2)})
            replay = pub.assemble("AAPL", revoked, {**reads(3), k: reads(0)[k]}, at(4))
            self.assertIsNone(replay["windows"][k])
            self.assertEqual(replay["withdrawnAt"][k], at(2))
            same = pub.assemble("AAPL", replay, {**reads(4), k: reads(2)[k]}, at(5))
            self.assertIsNone(same["windows"][k])
            newer = pub.assemble("AAPL", same, reads(3), at(6))
            self.assertTrue(newer["windows"][k]["bars"])
            self.assertNotIn("withdrawnAt", newer)

    def test_clock_advances_on_same_values_and_conflicting_times_do_not_replace(self):
        first = pub.assemble("AAPL", {}, reads(0), at(1))
        checked = pub.assemble("AAPL", first, reads(3), at(4))
        for k in WINDOWS:
            self.assertEqual(checked["windows"][k]["asOf"], at(3))
        delayed = reads(2)
        delayed["1Y"]["bars"][0]["close"] = 10
        self.assertIs(pub.assemble("AAPL", checked, delayed, at(5)), checked)
        conflict = reads(3)
        conflict["1Y"]["bars"][0]["close"] = 10
        stopped = pub.assemble("AAPL", checked, conflict, at(5))
        self.assertIsNone(stopped["windows"]["1Y"])
        corrected = reads(6)
        corrected["1Y"]["bars"][0]["close"] = 10
        self.assertEqual(pub.assemble("AAPL", stopped, corrected, at(7))["windows"]["1Y"]["bars"][0]["close"], 10)

    def test_cross_window_notice_applies_during_outage(self):
        original = pub.assemble("AAPL", {}, reads(0), at(1))
        raw = reads(2)
        raw["1W"] = None
        raw["1Y"]["historyPendingTradingDates"] = [fx.FRIDAY]
        raw["1Y"]["historyIntegrityPending"] = True
        alert = pub.assemble("AAPL", original, raw, at(3))
        self.assertNotIn(fx.SLOTS[0], alert["windows"]["1W"]["regularBarEvidence"]["verifiedTimes"])
        self.assertEqual(len(alert["windows"]["5Y"]["bars"]), 1)
        self.assertEqual(len(alert["windows"]["ALL"]["bars"]), 2)
        self.assertIsNone(alert["windows"]["1Y"])
        self.assertEqual(pub.history.checked(alert, "AAPL"), alert)

    def test_reuse_requires_identical_canonical_week(self):
        original = pub.assemble("AAPL", {}, reads(0), at(1))
        raw = reads(0)["1W"]
        del raw["regularBarEvidence"]
        raw.update(isCached=True, coverageStatus="cached")
        prior = original["windows"]["1W"]
        self.assertEqual(pub.choose(raw, prior, "AAPL", "1W"), prior)
        raw["bars"][0]["close"] = 10
        self.assertIsNone(pub.choose(raw, prior, "AAPL", "1W"))

    def test_another_withdrawal_when_every_window_is_already_empty(self):
        first = pub.assemble("AAPL", {}, reads(0), at(1))
        for n, day in [(2, "2025-03-06"), (4, fx.FRIDAY)]:
            notice = reads(n-1)
            for h in notice.values():
                h.update(historyIntegrityPending=True, historyPendingTradingDates=[day])
            first = pub.assemble("AAPL", first, notice, at(n))
            self.assertFalse(any(first["windows"].values()))
            self.assertEqual(first["withdrawnAt"], dict.fromkeys(WINDOWS, at(n)))
            self.assertEqual(first["affectedAt"][day], at(n))
        self.assertIs(pub.assemble("AAPL", first, reads(3), at(5)), first)
        self.assertIs(pub.assemble("AAPL", first, dict.fromkeys(WINDOWS), at(6)), first)
        newer = reads(7)
        newer["1Y"]["dailyObservedAfterNyDay"][fx.midnight(fx.FRIDAY)] = at(4)
        masked = pub.assemble("AAPL", first, newer, at(8))
        self.assertEqual(masked["affectedAt"][fx.FRIDAY], at(4))
        self.assertNotIn(fx.midnight(fx.FRIDAY), masked["windows"]["1Y"]["dailyObservedAfterNyDay"])
        self.assertNotIn(fx.SLOTS[0], masked["windows"]["1W"]["regularBarEvidence"]["verifiedTimes"])
        restored = pub.assemble("AAPL", masked, reads(9), at(10))
        self.assertNotIn("affectedAt", restored)
        self.assertEqual(len(restored["windows"]["1Y"]["bars"]), 2)

    def test_later_window_time_does_not_certify_a_revoked_daily_bar(self):
        first = pub.assemble("AAPL", {}, reads(0), at(1))
        notice = reads(2)
        notice["1Y"].update(historyIntegrityPending=True, historyPendingTradingDates=[fx.FRIDAY])
        empty_daily = pub.assemble("AAPL", first, notice, at(3))
        self.assertIsNone(empty_daily["windows"]["1Y"])
        new = reads(4)
        new["1Y"]["dailyObservedAfterNyDay"] = reads(1)["1Y"]["dailyObservedAfterNyDay"]
        partial = pub.assemble("AAPL", empty_daily, new, at(5))
        self.assertEqual(len(partial["windows"]["1Y"]["bars"]), 1)
        self.assertEqual(partial["affectedAt"], {fx.FRIDAY: at(3)})
        self.assertNotIn(fx.SLOTS[0], partial["windows"]["1W"]["regularBarEvidence"]["verifiedTimes"])
        clean = pub.assemble("AAPL", partial, reads(6), at(7))
        self.assertEqual(len(clean["windows"]["1Y"]["bars"]), 2)
        self.assertNotIn("affectedAt", clean)

    def test_daily_proof_survives_a_correction_and_later_window_clocks(self):
        first = pub.assemble("AAPL", {}, reads(0), at(1))
        notice = reads(2)
        notice["1Y"].update(historyIntegrityPending=True, historyPendingTradingDates=[fx.FRIDAY])
        stopped = pub.assemble("AAPL", first, notice, at(3))
        repeat = pub.assemble("AAPL", stopped, notice, at(4))
        self.assertEqual(repeat["windows"], stopped["windows"])
        self.assertEqual(repeat["affectedAt"], {fx.FRIDAY: at(4)})
        corrected = reads(5)
        corrected["1Y"]["bars"][1]["close"] = 11
        current = pub.assemble("AAPL", repeat, corrected, at(6))
        self.assertEqual(current["windows"]["1Y"]["bars"][1]["close"], 11)
        for proof in (at(1), at(4), at(5)):
            delayed = reads(7)
            delayed["1Y"]["dailyObservedAfterNyDay"][fx.midnight(fx.FRIDAY)] = proof
            current = pub.assemble("AAPL", current, delayed, at(8))
            self.assertEqual(current["windows"]["1Y"]["bars"][1]["close"], 11)
        new = pub.assemble("AAPL", current, reads(9), at(10))
        self.assertEqual(new["windows"]["1Y"]["bars"][1]["close"], 12)

    def test_equivalent_utc_spellings_match_the_same_daily_row(self):
        first = pub.assemble("AAPL", {}, reads(3), at(4))
        for suffix in (".0Z", ".000Z", ".000000Z"):
            delayed = reads(5)
            row = delayed["1Y"]["bars"][1]
            proof = delayed["1Y"]["dailyObservedAfterNyDay"]
            del proof[row["time"]]
            row.update(time=row["time"][:-1] + suffix, close=11)
            proof[row["time"]] = at(2)
            packet = pub.assemble("AAPL", first, delayed, at(6))
            self.assertEqual(packet["windows"]["1Y"], first["windows"]["1Y"])

    def test_only_expected_regular_files_are_read(self):
        data = pub.assemble("AAPL", {}, reads(0), at(1))
        encoded = json.dumps(data).encode()
        name = b"100644 blob fake 123\tAAPL.json\x00"
        with patch.object(pub, "FILES", {"AAPL.json": "AAPL"}), patch.object(pub, "git") as git:
            git.side_effect = [name, encoded]
            self.assertEqual(pub.read_tree("oid"), {"AAPL.json": data})
            for listing in (b"", name + name, name.replace(b"AAPL.json", b"bad.txt"),
                            name.replace(b"100644", b"120000"), name.replace(b"123", b"99999999")):
                git.side_effect = [listing]
                with self.assertRaises(ValueError):
                    pub.read_tree("oid")
            tampered = copy.deepcopy(data)
            tampered["account"] = "unexpected"
            git.side_effect = [name, json.dumps(tampered).encode()]
            with self.assertRaises(ValueError):
                pub.read_tree("oid")

    def test_push_checks_staged_blobs_and_uses_fixed_branch(self):
        data = pub.assemble("AAPL", {}, reads(0), at(1))
        with TemporaryDirectory() as folder, patch.object(pub, "FILES", {"AAPL.json": "AAPL"}), patch.object(pub, "git") as git:
            batch = {"AAPL.json": data, **{f"AAPL.w{n}.json": pub.weekly.envelope(data, n, None)
                                         for n in pub.weekly.PAGES}}
            listing = b"".join(f"100644 blob fake 123\t{name}\x00".encode() for name in batch)
            git.side_effect = [b"", b"", b"tree", listing, *(json.dumps(obj).encode() for obj in batch.values()),
                               b"commit", b"", b""]
            with self.assertRaises(ValueError):
                pub.push(Path(folder), "previous", {"AAPL.json": data})
            git.assert_not_called()
            pub.push(Path(folder), "previous", batch)
            self.assertEqual(git.call_args_list[1].args, ("add", "--", *batch))
            self.assertEqual(git.call_args_list[4 + len(batch)].args[:4], ("commit-tree", "tree", "-p", "previous"))
            self.assertEqual(git.call_args.args[-1], "refs/heads/public-history-v1:refs/heads/public-history-v1")

    def test_outage_cannot_wipe_the_branch(self):
        with patch.object(pub.history, "read_window", return_value=None), patch.object(pub.time, "sleep"):
            with self.assertRaises(ValueError):
                pub.collect({})

    def test_denied_window_with_three_timeouts(self):
        row = pub.assemble("AAPL", {}, reads(0), at(1))
        with patch.object(pub, "FILES", {"AAPL.json": "AAPL"}), patch.object(pub.time, "sleep"), \
                patch.object(pub.history, "read_window", side_effect=lambda _, k: {} if k == "5Y" else None):
            new = pub.collect({"AAPL.json": row})["AAPL.json"]
            self.assertIsNone(new["windows"]["5Y"])
            self.assertEqual(new["windows"]["ALL"], row["windows"]["ALL"])
            self.assertEqual(set(new["withdrawnAt"]), {"5Y"})


if __name__ == "__main__":
    unittest.main()
