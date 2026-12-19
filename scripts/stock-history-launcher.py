"""Generate the independent, per-user LaunchAgent for long stock history."""
import os
from pathlib import Path
import plistlib
import re
import stat
import sys


LABEL = "io.github.disketr.tidal-macro.history"
PUBLISHER = "publish-stock-history.py"
# Share only the existing Git transport and read-only market client. Neither
# the minute-feed job nor the extended-hours job is invoked by this agent.
REQUIRED = ("export-stock-feed.py", "publish-stock-feed.py", "export-stock-history.py", PUBLISHER,
            "weekly_history.py", "publish-stock-extended.py", "venue_model.py", "gh")


def definition(folder, python, label=LABEL):
    env = {"PATH": "/usr/bin:/bin", "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        value = os.environ.get(key, "")
        match = re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):([0-9]{1,5})/?", value)
        if match and 1 <= int(match[1]) <= 65535:
            env[key] = value
    # No --once or calendar override. The publisher decides when a run is due.
    return dict(Label=label, ProgramArguments=[str(python), "-I", "-B", str(folder / PUBLISHER)],
                WorkingDirectory=str(folder), EnvironmentVariables=env, ProcessType="Background",
                RunAtLoad=True, StartInterval=1800, Umask=0o077, StandardErrorPath=str(folder / "publish-errors.log"))


def check_staging(folder):
    uid = os.getuid()
    try:
        root = folder.lstat()
        if not stat.S_ISDIR(root.st_mode) or root.st_uid != uid or stat.S_IMODE(root.st_mode) != 0o700:
            raise SystemExit("Expected a user-owned 0700 history folder")
        for name in REQUIRED:
            item = (folder / name).lstat()
            needed = stat.S_IRUSR | (stat.S_IXUSR if name == "gh" else 0)
            if (not stat.S_ISREG(item.st_mode) or item.st_uid != uid or item.st_mode & 0o022
                    or item.st_mode & needed != needed):
                raise SystemExit(f"Check ownership and permissions of {name}")
    except OSError as exc:
        raise SystemExit("Stage all reviewed history dependencies and gh in public-history") from exc


def main():
    if sys.platform != "darwin" or sys.version_info[:2] != (3, 12):
        raise SystemExit("Run on macOS with Python 3.12")
    home = Path.home()
    folder = home / "Library/Application Support/tidal-macro/public-history"
    check_staging(folder)
    target = home / "Library/LaunchAgents" / (LABEL + ".plist")
    data = plistlib.dumps(definition(folder, sys.executable))
    target.parent.mkdir(mode=0o700, exist_ok=True)
    if target.parent.is_symlink():
        raise SystemExit("Expected a local LaunchAgents directory")
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as out:
        out.write(data)


if __name__ == "__main__":
    main()
