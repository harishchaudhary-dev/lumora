import os
import secrets
import sys
from pathlib import Path

from dotenv import load_dotenv

for _s in (sys.stdout, sys.stderr):          # Windows consoles default to cp1252, which cannot print "→"
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DATA_DIR = Path(os.environ["DATA_DIR"]).resolve() if os.environ.get("DATA_DIR") else ROOT / "data"
PUBLIC_DIR = ROOT / "public"
VIEWS_DIR = ROOT / "views"
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _secret() -> str:
    """Session-signing secret: env var wins, otherwise generated once and kept in data/."""
    if os.environ.get("SESSION_SECRET"):
        return os.environ["SESSION_SECRET"]
    f = DATA_DIR / "secret.key"
    try:
        return f.read_text("utf8").strip()
    except OSError:
        pass
    s = secrets.token_hex(32)
    f.write_text(s, "utf8")
    return s


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name) or default


_port = _env("PORT", "3000")


class Config:
    port = int(_port)
    rate_limit_per_min = int(_env("RATE_LIMIT_PER_MIN", "20"))
    session_secret = _secret()
    app_url = _env("APP_URL", f"http://localhost:{_port}").rstrip("/")
    google = {"id": _env("GOOGLE_CLIENT_ID"), "secret": _env("GOOGLE_CLIENT_SECRET")}
    github = {"id": _env("GITHUB_CLIENT_ID"), "secret": _env("GITHUB_CLIENT_SECRET")}
    session_days = 7
    secure_cookie = os.environ.get("NODE_ENV") == "production" or os.environ.get("LUMORA_ENV") == "production"
    gemini_key = _env("GEMINI_API_KEY")
    # Tried in order; a model that errors or stalls falls through to the next one.
    gemini_models = [m.strip() for m in _env(
        "GEMINI_MODELS", "gemini-3.8-flash,gemini-3-flash-preview,gemini-3.1-flash-lite,gemini-3.5-flash-lite"
    ).split(",") if m.strip()]
    claude_model = _env("LUMORA_MODEL", "claude-opus-5-5")


config = Config()
