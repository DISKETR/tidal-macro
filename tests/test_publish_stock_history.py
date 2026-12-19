"""Exercise the history publisher using local fixtures, never the service or a remote."""
import copy
import datetime as dt
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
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


class Publisher(unittest.TestCase):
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
            git.side_effect = [b"", b"", b"tree", b"100644 blob fake 123\tAAPL.json\x00",
                               json.dumps(data).encode(), b"commit", b"", b""]
            pub.push(Path(folder), "previous", {"AAPL.json": data})
            self.assertEqual(git.call_args_list[1].args, ("add", "--", "AAPL.json"))
            self.assertEqual(git.call_args_list[5].args[:4], ("commit-tree", "tree", "-p", "previous"))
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
