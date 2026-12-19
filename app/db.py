"""SQLite (Python standard library). One connection per thread; the schema is identical to the earlier Node version,
so an existing data/lumora.db keeps working."""
import sqlite3
import threading
from contextlib import contextmanager

from .config import DATA_DIR

_DB_FILE = str(DATA_DIR / "lumora.db")
_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  salt TEXT, hash TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL, sub TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, sub)
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'general',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats (user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, id);
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('file','text')),
  name TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_att_msg ON attachments (message_id);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, prefix TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_keys_user ON api_keys (user_id);
"""


def conn() -> sqlite3.Connection:
    c = getattr(_local, "c", None)
    if c is None:
        c = sqlite3.connect(_DB_FILE, isolation_level=None, check_same_thread=False, timeout=15)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys = ON")
        _local.c = c
    return c


def one(sql: str, *args):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def all_(sql: str, *args) -> list[dict]:
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def run(sql: str, *args) -> sqlite3.Cursor:
    return conn().execute(sql, args)


@contextmanager
def tx():
    c = conn()
    c.execute("BEGIN")
    try:
        yield c
        c.execute("COMMIT")
    except BaseException:
        c.execute("ROLLBACK")
        raise


def _has_col(table: str, col: str) -> bool:
    return any(r["name"] == col for r in all_(f"PRAGMA table_info({table})"))


def init() -> None:
    c = conn()
    c.execute("PRAGMA journal_mode = WAL")
    c.executescript(SCHEMA)
    # additive migrations (safe on an existing database)
    if not _has_col("chats", "pinned"):
        c.execute("ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
    if not _has_col("users", "sv"):
        c.execute("ALTER TABLE users ADD COLUMN sv INTEGER NOT NULL DEFAULT 0")  # bumped to sign out every device
    if not _has_col("users", "settings"):
        c.execute("ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'")


init()
