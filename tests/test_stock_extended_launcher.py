"""Exercise the extended-hours LaunchAgent in a temporary home without starting any service."""
import importlib.util
import os
from pathlib import Path
import plistlib
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/stock-extended-launcher.py"
spec = importlib.util.spec_from_file_location("stock_extended_launcher", SCRIPT)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)
LABEL = "io.github.disketr.tidal-macro.sessions"
FILES = ("export-stock-feed.py", "publish-stock-feed.py", "venue_model.py",
         "publish-stock-extended.py", "gh")
BASE_ENV = {"PATH": "/usr/bin:/bin", "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}


class ExtendedLauncherTests(unittest.TestCase):
    def setUp(self):
        self.env = {}
        self.enterContext(patch.object(os, "environ", self.env))
        home = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(Path, "home", return_value=home))
        self.enterContext(patch.object(sys, "platform", "darwin"))
        self.enterContext(patch.object(sys, "version_info", (3, 12, 0)))
        self.addCleanup(os.umask, os.umask(0o022))
        self.folder = home / "Library/Application Support/tidal-macro/public-sessions"
        self.folder.mkdir(mode=0o700, parents=True)
        self.target = home / "Library/LaunchAgents" / (LABEL + ".plist")
        self.target.parent.mkdir()
        for name in FILES:
            (self.folder / name).touch(mode=0o700 if name == "gh" else 0o600)

    def assert_rejected(self):
        with self.assertRaises(SystemExit):
            launcher.main()
        self.assertFalse(self.target.exists())

    def test_session_plist_leaves_feed_and_history_untouched(self):
        for label, component in (("iex", "feed"), ("history", "history")):
            sibling = self.folder.with_name("public-" + component)
            sibling.mkdir(mode=0o700)
            (sibling / f"publish-stock-{component}.py").write_bytes(b"fixture")
            (sibling / "publish-errors.log").write_text(component)
            other = self.target.with_name(f"io.github.disketr.tidal-macro.{label}.plist")
            other.write_bytes(plistlib.dumps({"Label": other.stem}))

        def other_files():
            library = self.target.parent.parent
            return {p: p.read_bytes() for p in library.rglob("*") if p.is_file() and p != self.target}

        before = other_files()
        launcher.main()
        self.assertEqual(other_files(), before)
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o600)
        raw = self.target.read_bytes()
        data = plistlib.loads(raw)
        self.assertEqual(data["Label"], LABEL)
        self.assertEqual(data["ProgramArguments"],
                         [sys.executable, "-I", "-B", str(self.folder / "publish-stock-extended.py")])
        self.assertEqual(data["WorkingDirectory"], str(self.folder))
        self.assertEqual(Path(data["StandardErrorPath"]).parent, self.folder)
        self.assertEqual(data["ProcessType"], "Background")
        self.assertEqual(data["Umask"], 0o077)
        self.assertEqual(data["StartInterval"], 300)
        self.assertIs(data["RunAtLoad"], True)
        self.assertEqual(data["EnvironmentVariables"], BASE_ENV)
        self.env["HTTPS_PROXY"] = "http://localhost:8080"
        with self.assertRaises(FileExistsError):
            launcher.main()
        self.assertEqual(self.target.read_bytes(), raw)
        self.assertEqual(other_files(), before)

    def test_only_http_loopback_proxies_are_inherited(self):
        allowed = {"HTTP_PROXY": "http://localhost:1", "HTTPS_PROXY": "http://127.0.0.1:65535/",
                   "http_proxy": "http://127.0.0.1:7890", "https_proxy": "http://localhost:8080/"}
        self.env.update(allowed, ALL_PROXY=allowed["HTTP_PROXY"], PATH="untrusted", GH_TOKEN="dummy")

        def environment():
            return launcher.definition(self.folder, sys.executable, LABEL)["EnvironmentVariables"]

        self.assertEqual(environment(), {**BASE_ENV, **allowed})
        for bad in ("https://localhost:80", "http://localhost:0", "http://127.0.0.1:65536",
                    "http://127.0.0.1.evil:80", "http://user@localhost:80", "http://localhost:80/a",
                    "http://localhost:80?query", "http://192.0.2.1:80", "http://localhost:80\n"):
            with self.subTest(proxy=bad):
                self.env.update(dict.fromkeys(allowed, bad))
                self.assertEqual(environment(), BASE_ENV)

    def test_all_five_dependencies_must_be_local_regular_and_safe(self):
        for name in FILES:
            with self.subTest(name=name):
                path = self.folder / name
                moved = self.folder.parent / name
                path.rename(moved)
                self.assert_rejected()
                path.symlink_to(moved)
                self.assert_rejected()
                path.unlink()
                path.mkdir()
                self.assert_rejected()
                path.rmdir()
                moved.rename(path)
                for mode in (0o720, 0o702, 0o100):
                    path.chmod(mode)
                    self.assert_rejected()
                path.chmod(0o700 if name == "gh" else 0o600)
        (self.folder / "gh").chmod(0o600)
        self.assert_rejected()

    def test_private_real_folder_owned_by_current_user(self):
        with patch.object(os, "getuid", return_value=os.getuid() + 1):
            self.assert_rejected()
        for mode in (0o750, 0o701, 0o500):
            self.folder.chmod(mode)
            self.assert_rejected()
        self.folder.chmod(0o700)
        moved = self.folder.with_name("public-history")
        self.folder.rename(moved)
        self.assert_rejected()
        self.folder.symlink_to(moved, target_is_directory=True)
        self.assert_rejected()

    def test_launchagents_directory_cannot_redirect_plist(self):
        agents = self.target.parent
        elsewhere = agents.with_name("elsewhere")
        agents.rename(elsewhere)
        agents.symlink_to(elsewhere, target_is_directory=True)
        self.assert_rejected()
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_unsupported_platform_or_python(self):
        with patch.object(sys, "platform", "linux"):
            self.assert_rejected()
        with patch.object(sys, "version_info", (3, 11, 0)):
            self.assert_rejected()


if __name__ == "__main__":
    unittest.main()
