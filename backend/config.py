"""Private loopback-only service configuration. Never include secrets in repr or logs."""

from dataclasses import dataclass, field
from pathlib import Path
import os
import re
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Settings:
    database: Path
    public: Path | None = None
    origin: str = "http://127.0.0.1:8765"
    owner: str = ""
    key: str = field(default="", repr=False)
    secret: str = field(default="", repr=False)
    finnhub: str = field(default="", repr=False)
    stream_limit: int = 30
    network: str = "direct"

    def __post_init__(self):
        if self.network not in ("direct", "system"):
            raise ValueError("invalid_network_mode")
        u = urlsplit(self.origin)
        local = u.scheme == "http" and u.hostname == "127.0.0.1" and u.port is not None
        remote = (
            u.scheme == "https"
            and bool(
                re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net", u.hostname or "")
            )
            and u.port is None
            and bool(self.owner.strip())
        )
        if (
            not (local or remote)
            or u.path
            or u.query
            or u.fragment
            or u.username
            or u.password
            or self.origin != f"{u.scheme}://{u.netloc}"
        ):
            raise ValueError("invalid_private_origin")
        if not self.database.is_absolute() or self.database.is_relative_to(
            Path(__file__).resolve().parents[1]
        ):
            raise ValueError("private_database_must_be_outside_repository")
        if self.public and (
            self.public.name != "public"
            or not self.public.is_dir()
            or not (self.public / "index.html").is_file()
            or self.database.resolve().is_relative_to(self.public.resolve())
        ):
            raise ValueError("invalid_public_directory")
        if not 1 <= self.stream_limit <= 30:
            raise ValueError("invalid_stream_limit")

    @classmethod
    def from_env(cls):
        e = os.environ
        return cls(
            Path(e["WATCHLIST_DB_PATH"]).resolve(),
            Path(e["WATCHLIST_PUBLIC_DIR"]).resolve()
            if e.get("WATCHLIST_PUBLIC_DIR")
            else None,
            e.get("WATCHLIST_ORIGIN", "http://127.0.0.1:8765"),
            e.get("WATCHLIST_TAILSCALE_USER", ""),
            e.get("ALPACA_API_KEY", ""),
            e.get("ALPACA_SECRET_KEY", ""),
            e.get("FINNHUB_API_KEY", ""),
            int(e.get("WATCHLIST_STREAM_LIMIT", "30")),
            e.get("WATCHLIST_NETWORK", "direct"),
        )
