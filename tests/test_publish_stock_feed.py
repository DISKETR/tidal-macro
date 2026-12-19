"""Offline publication tests. No Git, gh, exporter process or network runs here."""
from copy import deepcopy
import datetime as dt
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


pub = module("publish_stock_feed", "scripts/publish-stock-feed.py")
fixture = module("export_fixtures", "tests/test_export_stock_feed.py")
NEXT = "2025-06-02T20:24:00.000000Z"
HEAD = "1" * 40
NEXT_HEAD = "2" * 40
TREE = "3" * 40


def batch():
    rows = {}
    for name, symbol in pub.FILES.items():
        history = fixture.history(symbol)
        history["regularBarEvidence"].update(verifiedTimes=[fixture.OPEN, fixture.SECOND], conflictingTimes=[])
        rows[name] = dict(symbol=symbol, version=1, generatedAt=fixture.READ,
                          quote=pub.feed.quote(fixture.quote(symbol), symbol), history=history)
    return rows


def write(folder, rows):
    for name, obj in rows.items():
        pub.feed.save(folder / name, obj)


class PublishTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.repo = self.root / "snapshot"
        self.old, self.fresh, self.calls = batch(), batch(), []
        self.head, self.indexed = HEAD, True
        self.prior = {}
        self.seed = self.root / "seed"
        self.seed.mkdir()
        for change in (patch.object(pub, "ROOT", self.root), patch.object(pub, "git", self.git),
                       patch.object(pub.subprocess, "run", self.export)):
            change.start()
            self.addCleanup(change.stop)

    def test_flat_trade_never_accepts_booleans_as_numbers(self):
        obj = deepcopy(self.old["AAPL.json"])
        q = obj["quote"]
        q["previousClose"] = q["price"]
        obj["quote"] = pub.feed.quote(q, "AAPL")
        self.assertEqual(obj["quote"]["changePercent"], 0)
        pub.payload(json.dumps(obj).encode(), "AAPL")
        for field in ("change", "changePercent"):
            with self.subTest(field=field):
                changed = deepcopy(obj)
                changed["quote"][field] = False
                with self.assertRaises(ValueError):
                    pub.payload(json.dumps(changed).encode(), "AAPL")

    def blobs(self, oid):
        if oid == self.head:
            files = {name: json.dumps(obj).encode() for name, obj in self.old.items()}
            if self.indexed:
                files["directory.json"] = json.dumps(pub.directory(self.old)).encode()
            return files
        self.assertEqual(oid, TREE)
        return {name: (self.repo / name).read_bytes() for name in self.calls_for("add")[-1][2:]}

    def git(self, *args):
        self.calls.append(args)
        command = args[0]
        if command == "init":
            (self.repo / ".git").mkdir()
            self.assertEqual(args[-2:], ("--initial-branch", pub.BRANCH))
        elif command == "symbolic-ref":
            return pub.REF.encode()
        elif command == "ls-remote":
            self.assertEqual(args[1:], ("--heads", pub.URL, pub.REF))
            return f"{self.head}\t{pub.REF}\n".encode() if self.old else b""
        elif command == "fetch":
            self.assertEqual(args[-2:], (pub.URL, pub.REF))
        elif command == "ls-tree":
            self.assertEqual(args[1:3], ("-l", "-z"))
            files = self.blobs(args[-1])
            self.contents = list(files.values())
            return "".join(f"100644 blob {n:040x} {len(raw)}\t{name}\0"
                           for n, (name, raw) in enumerate(files.items())).encode()
        elif command == "cat-file":
            return self.contents[int(args[2], 16)]
        elif command == "write-tree":
            return TREE.encode()
        elif command == "commit-tree":
            return NEXT_HEAD.encode()
        elif command not in ("read-tree", "for-each-ref", "add", "update-ref", "push"):
            self.fail(args)
        return b""

    def export(self, cmd, **kwargs):
        self.assertEqual(cmd[:4], [sys.executable, "-I", "-B", str(pub.EXPORT)])
        self.assertFalse(any(Path(cmd[4]).iterdir()))
        if self.old:
            self.assertEqual(cmd[5], "--prior")
            self.prior = pub.read_folder(Path(cmd[6]))
        if self.fresh is None:
            raise subprocess.CalledProcessError(1, cmd)
        write(Path(cmd[4]), self.fresh)

    def calls_for(self, op):
        return [args for args in self.calls if args[0] == op]

    def test_schedule_uses_new_york_in_both_seasons(self):
        for day, utc_open in (("2025-06-02", 8), ("2025-01-06", 9)):
            opened = dt.datetime.fromisoformat(day).replace(hour=utc_open, tzinfo=dt.timezone.utc)
            for minutes, ok in ((-1, False), (0, True), (975, True), (976, False), (5*1440, False)):
                self.assertEqual(pub.trading_hours(opened + dt.timedelta(minutes=minutes)), ok)

    def test_seed_new_branch_only_and_explicit_paths(self):
        self.old = {}
        write(self.seed, self.fresh)
        self.assertEqual(pub.publish(seed=True), "published")
        self.assertEqual(len(pub.FILES), 29)
        self.assertEqual(self.calls_for("add"), [("add", "--", *pub.FILES, "directory.json")])
        self.assertNotIn("-p", self.calls_for("commit-tree")[0])
        self.assertEqual(self.calls_for("update-ref"), [("update-ref", pub.REF, NEXT_HEAD)])
        self.assertEqual(self.calls_for("push"), [
            ("push", "--no-follow-tags", "--recurse-submodules=no",
             "https://github.com/DISKETR/tidal-macro.git", "refs/heads/public-iex-v1:refs/heads/public-iex-v1")])
        self.old = batch()
        with self.assertRaises(ValueError):
            pub.publish(seed=True)
        self.assertEqual(len(self.calls_for("push")), 1)

    def test_upgrade_once_without_changing_stocks_or_mixing_cache_clocks(self):
        self.indexed = False
        current = self.fresh["NVDA.json"]
        current["generatedAt"] = current["quote"]["receivedAt"] = NEXT
        self.assertEqual(pub.publish(), "published")
        self.assertEqual(self.prior, self.old)
        self.assertEqual(pub.read_folder(self.root / "verified"), self.fresh)
        self.assertEqual({p.name for p in self.repo.iterdir()}, {".git", "directory.json", *pub.FILES})
        for name in pub.FILES:
            self.assertEqual(json.loads((self.repo / name).read_bytes()), self.old[name])
        self.assertEqual(json.loads((self.repo / "directory.json").read_bytes()), pub.directory(self.old))
        self.assertEqual(self.calls_for("commit-tree")[0][2:4], ("-p", HEAD))
        self.indexed, self.head = True, NEXT_HEAD
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(self.prior["NVDA.json"], current)
        self.assertEqual(len(self.calls_for("commit-tree")), 1)
        self.assertEqual(len(self.calls_for("push")), 1)

    def test_upgrade_after_rejection_rechecks_new_parent_and_respects_its_withdrawal(self):
        self.indexed = False
        def reject(*args):
            if args[0] == "push":
                raise subprocess.CalledProcessError(1, args)
            return self.git(*args)
        with patch.object(pub, "git", reject), self.assertRaises(subprocess.CalledProcessError):
            pub.publish()
        self.assertTrue((self.repo / "directory.json").is_file())
        self.assertFalse(any((self.root / "verified").iterdir()))
        self.head = "4" * 40
        self.old["AAPL.json"].update(quote=None, history=None, generatedAt=NEXT)
        self.assertEqual(pub.publish(), "published")
        self.assertEqual(self.calls_for("commit-tree")[-1][2:4], ("-p", self.head))
        actual = json.loads((self.repo / "directory.json").read_bytes())["rows"]["AAPL"]
        self.assertEqual(actual, dict(generatedAt=NEXT, quote=None, history=None))
        self.assertEqual(pub.read_folder(self.root / "verified"), self.old)

    def test_poll_only_changes_skip_commit_but_preserve_exact_local_proof(self):
        current = self.fresh["NVDA.json"]
        current.update(generatedAt=NEXT)
        current["history"].update(asOf=NEXT, coverageStatus="provider", isCached=False)
        current["history"]["regularBarEvidence"]["asOf"] = NEXT
        current["quote"].update(receivedAt=NEXT, isCached=False)
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(self.prior, self.old)
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(self.prior["NVDA.json"], current)
        self.assertFalse(self.calls_for("commit-tree") or self.calls_for("push"))

    def test_only_real_changes_update_dates_and_retractions_cannot_restore_prior(self):
        for fresh in self.fresh.values():
            fresh.update(generatedAt=NEXT)
            fresh["history"]["asOf"] = NEXT
            fresh["history"]["regularBarEvidence"]["asOf"] = NEXT
        self.fresh["NVDA.json"]["quote"] = pub.feed.quote(dict(fixture.quote(), price=104), "NVDA")
        self.fresh["MU.json"]["history"] = None
        self.fresh["GOOG.json"]["quote"] = None
        self.fresh["TSLA.json"]["quote"]["isStale"] = True
        self.assertEqual(pub.publish(), "published")
        def read(name):
            return json.loads((self.repo / (name + ".json")).read_text())
        self.assertEqual(read("AAPL"), self.old["AAPL.json"])
        self.assertEqual(read("NVDA")["quote"]["price"], 104)
        self.assertEqual(read("NVDA")["history"]["asOf"], fixture.READ)
        self.assertIsNone(read("MU")["history"])
        self.assertIsNone(read("GOOG")["quote"])
        self.assertTrue(read("TSLA")["quote"]["isStale"])
        rows = read("directory")["rows"]
        self.assertEqual(rows["NVDA"]["quote"], read("NVDA")["quote"])
        self.assertEqual(rows["NVDA"]["history"]["asOf"], fixture.READ)
        self.assertIsNone(rows["MU"]["history"])
        self.assertIsNone(rows["GOOG"]["quote"])
        self.assertTrue(rows["TSLA"]["quote"]["isStale"])
        self.assertEqual(self.calls_for("commit-tree")[0][2:4], ("-p", HEAD))

    def test_regression_rejected_by_event_revision_trading_day_and_both_watermarks(self):
        self.fresh["NVDA.json"]["quote"]["eventTime"] = "2025-06-02T13:30:59.999999Z"
        self.old["TSLA.json"]["quote"].update(quoteRevision=2, quoteIntegrity="verified")
        self.fresh["TSLA.json"]["quote"].update(quoteRevision=1, quoteIntegrity="verified",
                                                eventTime="2025-06-02T13:32:00Z")
        h = self.fresh["AAPL.json"]["history"]
        h["asOf"] = h["regularBarEvidence"]["asOf"] = "2025-06-02T20:21:00.250000Z"
        h["bars"][0]["volume"] = 111
        h = self.fresh["MU.json"]["history"]
        h["requestedEnd"] = h["fetchedThrough"] = "2025-06-02T19:59:00Z"
        h["postCloseReconciled"] = False
        h["bars"][0]["volume"] = 112
        self.fresh["RAM.json"]["history"]["postCloseReconciled"] = False
        row = self.fresh["META.json"]
        row["history"] = json.loads(json.dumps(row["history"]).replace(fixture.DAY, "2025-05-30"))
        for row in self.fresh.values():
            row["generatedAt"] = NEXT
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(pub.read_folder(self.root / "verified"), self.old)
        self.assertFalse(self.calls_for("push"))

    def test_withdrawn_values_cannot_reappear_from_an_old_snapshot(self):
        self.old["NVDA.json"].update(quote=None, history=None)
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(pub.read_folder(self.root / "verified")["NVDA.json"], self.old["NVDA.json"])
        row = self.fresh["NVDA.json"]
        row["generatedAt"] = NEXT
        row["history"]["asOf"] = row["history"]["regularBarEvidence"]["asOf"] = NEXT
        self.assertEqual(pub.publish(), "published")
        sent = json.loads((self.repo / "NVDA.json").read_text())
        self.assertIsNone(sent["quote"])
        self.assertEqual(sent["history"]["asOf"], NEXT)

    def test_independent_withdrawals_and_verified_new_revision_survive_older_values(self):
        q = self.fresh["NVDA.json"]
        q["quote"]["eventTime"] = fixture.OPEN
        q["history"] = None
        h = self.fresh["META.json"]
        h["quote"] = None
        h["history"]["asOf"] = h["history"]["regularBarEvidence"]["asOf"] = fixture.CLOSE
        h["generatedAt"] = fixture.CLOSE
        self.old["TSLA.json"]["quote"].update(quoteRevision=2, quoteIntegrity="verified")
        self.fresh["TSLA.json"]["quote"].update(quoteRevision=3, quoteIntegrity="verified",
                                                eventTime=fixture.OPEN)
        self.assertEqual(pub.publish(), "published")
        for folder in (self.repo, self.root / "verified"):
            def read(name):
                return pub.payload((folder / (name + ".json")).read_bytes(), name)
            self.assertEqual(read("NVDA")["quote"], self.old["NVDA.json"]["quote"])
            self.assertIsNone(read("NVDA")["history"])
            self.assertIsNone(read("META")["quote"])
            self.assertEqual(read("META")["history"], self.old["META.json"]["history"])
            self.assertEqual(read("TSLA")["quote"]["eventTime"], fixture.OPEN)
            self.assertEqual(read("TSLA")["quote"]["quoteRevision"], 3)

    def test_regression_between_last_public_and_newer_local_read_is_not_accepted(self):
        row = self.fresh["NVDA.json"]
        row["generatedAt"] = NEXT
        row["history"]["asOf"] = row["history"]["regularBarEvidence"]["asOf"] = NEXT
        self.assertEqual(pub.publish(), "unchanged")
        cached = deepcopy(row)
        middle = "2025-06-02T20:23:00Z"
        row["history"]["asOf"] = row["history"]["regularBarEvidence"]["asOf"] = middle
        row["history"]["bars"][0]["volume"] = 888
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(self.prior["NVDA.json"], cached)
        self.assertEqual(pub.read_folder(self.root / "verified")["NVDA.json"], cached)
        self.assertFalse(self.calls_for("push"))

    def test_local_cache_cannot_lower_published_watermark(self):
        cache = self.root / "verified"
        cache.mkdir()
        rows = batch()
        row = rows["NVDA.json"]
        row["generatedAt"] = NEXT
        row["history"]["asOf"] = row["history"]["regularBarEvidence"]["asOf"] = fixture.CLOSE
        write(cache, rows)
        self.assertEqual(pub.publish(), "unchanged")
        self.assertEqual(self.prior, self.old)
        self.assertEqual(pub.read_folder(cache), self.old)

    def test_only_crossing_a_verified_minute_boundary_changes_observations(self):
        def read(t):
            h = batch()["NVDA.json"]["history"]
            h.update(requestedEnd=t, fetchedThrough=t, asOf=t, postCloseReconciled=False)
            h["regularBarEvidence"]["asOf"] = t
            return h
        before = read("2025-06-02T13:31:30Z")
        edge = read("2025-06-02T13:32:00Z")
        after = read("2025-06-02T13:32:05Z")
        self.assertEqual(before["bars"], after["bars"])
        self.assertNotEqual(pub.observations(before), pub.observations(edge))
        self.assertEqual(pub.observations(edge), pub.observations(after))
        for key in ("asOf", "fetchedThrough"):
            held = {**after, key: "2025-06-02T13:31:59.999999Z"}
            self.assertEqual(pub.observations(held), pub.observations(before))
        # Exercise both the real exporter projection and the publication path.
        self.old["NVDA.json"]["history"] = pub.feed.history(before, "NVDA")
        self.fresh["NVDA.json"]["history"] = pub.feed.history(after, "NVDA")
        self.assertEqual(pub.publish(), "published")
        data = json.loads((self.repo / "NVDA.json").read_text())
        self.assertEqual(len(data["history"]["bars"]), 2)
        self.assertEqual(data["history"]["asOf"], after["asOf"])

    def test_outage_or_failed_push_stops_without_a_forced_retry(self):
        self.fresh = None
        with self.assertRaises(subprocess.CalledProcessError):
            pub.publish()
        self.assertFalse(self.calls_for("push"))
        self.fresh = batch()
        self.fresh["MU.json"]["quote"] = None
        def rejected(*args):
            if args[0] == "push":
                self.calls.append(args)
                raise subprocess.CalledProcessError(1, args)
            return self.git(*args)
        with patch.object(pub, "git", rejected), self.assertRaises(subprocess.CalledProcessError):
            pub.publish()
        self.assertEqual(len(self.calls_for("push")), 1)
        self.assertFalse(any("force" in a or a.startswith("+") for a in self.calls_for("push")[0]))
        self.assertFalse(any((self.root / "verified").iterdir()))

    def test_tree_rejects_extra_missing_duplicate_unsafe_and_oversized_entries(self):
        listing = self.git("ls-tree", "-l", "-z", HEAD)
        last = listing.rstrip(b"\0").split(b"\0")[-1] + b"\0"
        self.assertTrue(last.endswith(b"\tdirectory.json\0"))
        stocks = listing[:-len(last)]
        for bad in (listing + last, listing + last.replace(b"directory.json", b"OTHER.json"),
                    stocks.replace(b"AAPL.json", b"directory.json"), stocks.split(b"\0", 1)[1],
                    stocks + last.replace(b"100644", b"120000"),
                    stocks + last.replace(b"100644", b"100755"),
                    stocks + last.replace(b"100644 blob", b"040000 tree"),
                    stocks + last.replace(b"directory.json", b"dir/directory.json"),
                    stocks + f"100644 blob {HEAD} {pub.feed.MAX_BYTES + 1}\tdirectory.json\0".encode()):
            with self.subTest(entry=bad[-80:]), patch.object(pub, "git", return_value=bad) as git:
                with self.assertRaises(ValueError):
                    pub.snapshot(HEAD, allow_legacy=True)
                self.assertEqual(git.call_count, 1)
        with patch.object(pub, "git", return_value=stocks), self.assertRaises(ValueError):
            pub.snapshot(TREE)  # Legacy is only valid on input.

    def test_bad_remote_directory_cannot_supply_data_or_be_ignored(self):
        files = self.blobs(HEAD)
        raw = files["directory.json"]
        for bad in (b"{}", b'{"version":1,' + raw[1:], raw.replace(b'"version": 1', b'"version": true'),
                    raw.replace(b'"price": 103', b'"price": 104'), raw.replace(b'"AAPL":', b'"OTHER":'),
                    raw.replace(b'"points":', b'"private":0,"points":')):
            with self.subTest(case=bad[:60]), patch.object(self, "blobs", return_value={
                    **files, "directory.json": bad}), self.assertRaises(ValueError):
                pub.publish()
        self.assertFalse(self.prior or self.calls_for("push"))

    def test_staged_tree_must_match_final_verified_files(self):
        self.fresh["AAPL.json"]["quote"] = None
        remote = self.blobs(HEAD)
        original = self.blobs
        def stale(oid):
            files = original(oid)
            if oid == TREE:
                files["directory.json"] = remote["directory.json"]
            return files
        for replacement in (stale, lambda oid: remote):
            with patch.object(self, "blobs", replacement), self.assertRaises(ValueError):
                pub.publish()
        self.assertFalse(self.calls_for("commit-tree") or self.calls_for("push"))
        self.assertFalse(any((self.root / "verified").iterdir()))

    def test_directory_is_output_only_and_local_symlinks_fail_closed(self):
        self.fresh["directory.json"] = pub.directory(self.fresh)
        with self.assertRaises(ValueError):
            pub.publish()
        del self.fresh["directory.json"]
        target = self.root / "untouched"
        target.write_text("unchanged")
        (self.repo / "directory.json").symlink_to(target)
        with self.assertRaises(ValueError):
            pub.publish()
        self.assertEqual(target.read_text(), "unchanged")
        self.assertFalse(self.calls_for("add") or self.calls_for("push"))

    def test_bad_seed_private_field_missing_or_extra_files_and_symlinks(self):
        self.old = {}
        for change in ({"symbol": "AAPL"}, {"history": None}, {"secret": "do-not-emit"}):
            rows = deepcopy(self.fresh)
            rows["NVDA.json"].update(change)
            write(self.seed, rows)
            with self.assertRaises(ValueError):
                pub.publish(seed=True)
        self.fresh["NVDA.json"]["history"]["bars"][0]["private"] = True
        write(self.seed, self.fresh)
        with self.assertRaises(ValueError):
            pub.publish(seed=True)
        write(self.seed, batch())
        name = self.seed / "NVDA.json"
        name.unlink()
        with self.assertRaises(ValueError):
            pub.publish(seed=True)
        name.symlink_to(self.seed / "AAPL.json")
        with self.assertRaises(ValueError):
            pub.publish(seed=True)
        name.unlink()
        write(self.seed, batch())
        (self.seed / "OTHER.json").write_text("{}")
        with self.assertRaises(ValueError):
            pub.publish(seed=True)
        self.assertFalse(self.calls_for("add") or self.calls_for("push"))


class IsolationTests(unittest.TestCase):
    def test_only_http_loopback_proxies_survive(self):
        allowed = {"HTTP_PROXY": "http://127.0.0.1:7890", "https_proxy": "http://localhost:8080/"}
        denied = ["https://localhost:8080", "http://127.0.0.1:0", "http://localhost:65536",
                  "http://user@127.0.0.1:8080", "http://localhost:8000/path", "http://127.0.0.1.example:8000",
                  "http://localhost:9000?x", "http://192.0.2.1:8000", "http://127.0.0.1:8080@outside.test"]
        for bad in denied:
            with patch.dict(pub.os.environ, {**allowed, "ALL_PROXY": allowed["HTTP_PROXY"],
                            "HTTPS_PROXY": bad, "http_proxy": bad, "GH_TOKEN": "dummy"}), \
                    patch.object(pub.subprocess, "run") as run:
                pub.git("symbolic-ref", "HEAD")
                env = run.call_args.kwargs["env"]
                self.assertEqual({k: v for k, v in env.items() if k.lower().endswith("proxy")}, allowed)
                self.assertNotIn("GH_TOKEN", env)

    def test_git_helper_is_fixed_and_credentials_not_inherited(self):
        with patch.object(pub.subprocess, "run") as run:
            pub.git("symbolic-ref", "HEAD")
        args = run.call_args.args[0]
        env = run.call_args.kwargs["env"]
        self.assertEqual(args[:5], ["/usr/bin/git", "-c", "credential.helper=", "-c",
                                    'credential.helper=!"$TIDAL_GH" auth git-credential'])
        self.assertEqual(env["TIDAL_GH"], str(pub.ROOT / "gh"))
        self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "https")
        self.assertEqual(env["GIT_TERMINAL_PROMPT"], "0")
        self.assertIn("user.name=JACK", args)
        self.assertIn("user.email=152692718+DISKETR@users.noreply.github.com", args)

    def test_once_or_seed_overrides_schedule(self):
        with TemporaryDirectory() as tmp, patch.object(pub, "ROOT", Path(tmp)), \
                patch.object(pub, "trading_hours", return_value=False), patch.object(pub, "publish") as publish, \
                patch("builtins.print"):
            for flags in ([], ["--once"], ["--seed"]):
                with patch.object(sys, "argv", ["publish", *flags]):
                    self.assertEqual(pub.main(), 0)
            self.assertEqual([c.args for c in publish.call_args_list], [(False,), (True,)])


if __name__ == "__main__":
    unittest.main()
