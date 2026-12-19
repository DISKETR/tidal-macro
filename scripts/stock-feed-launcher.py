"""Generate a per-user LaunchAgent for reviewed, separately staged market scripts."""
import os
from pathlib import Path
import plistlib
import re
import sys


def definition(folder, python, label):
    # Only a local proxy is needed on some Macs. Never copy arbitrary environment
    # or shell commands to the agent definition.
    env = {"PATH": "/usr/bin:/bin", "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        value = os.environ.get(key, "")
        match = re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):([0-9]{1,5})/?", value)
        if match and 1 <= int(match[1]) <= 65535:
            env[key] = value
    return dict(Label=label, ProgramArguments=[str(python), "-I", "-B", str(folder/"publish-stock-feed.py")],
                WorkingDirectory=str(folder), EnvironmentVariables=env, ProcessType="Background",
                RunAtLoad=True, StartInterval=120, Umask=0o077, StandardErrorPath=str(folder/"publish-errors.log"))


if __name__ == "__main__":
    if sys.platform != "darwin" or sys.version_info[:2] != (3, 12):
        raise SystemExit("Run on macOS with Python 3.12")
    os.umask(0o077)
    label = "io.github.disketr.tidal-macro.iex"
    root = Path.home()/"Library/Application Support/tidal-macro/public-feed"
    target = Path.home()/"Library/LaunchAgents"/(label+".plist")
    if root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        raise SystemExit("Expected a user-owned 0700 feed folder")
    for name in ("export-stock-feed.py", "publish-stock-feed.py", "gh"):
        path = root/name
        if not path.is_file() or path.is_symlink() or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o022:
            raise SystemExit("Stage reviewed scripts and gh before installation")
    with target.open("xb") as out:
        plistlib.dump(definition(root, sys.executable, label), out)
