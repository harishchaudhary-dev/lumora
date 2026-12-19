import hashlib
import re
import secrets
import time
import uuid

from . import db
from .errors import ApiError

MAX_ACTIVE_KEYS = 10


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()  # keys are 256-bit random, so a fast hash is fine


def create_key(user_id: str, name) -> dict:
    """The full key is returned exactly once, here. Only its hash is stored."""
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:60] or "Untitled key"
    active = db.one("SELECT COUNT(*) n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL", user_id)["n"]
    if active >= MAX_ACTIVE_KEYS:
        raise ApiError(f"You can have at most {MAX_ACTIVE_KEYS} active keys. Revoke one first.", 409)
    key = "lum_" + secrets.token_urlsafe(32)
    row = {"id": str(uuid.uuid4()), "name": name, "prefix": key[:10], "createdAt": int(time.time() * 1000)}
    db.run("INSERT INTO api_keys (id,user_id,name,prefix,hash,created_at) VALUES (?,?,?,?,?,?)",
           row["id"], user_id, name, row["prefix"], _hash(key), row["createdAt"])
    return {**row, "key": key}


def list_keys(user_id: str) -> list[dict]:
    return db.all_("""SELECT id,name,prefix,created_at AS createdAt,last_used_at AS lastUsedAt FROM api_keys
                      WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC""", user_id)


def revoke_key(user_id: str, key_id: str) -> bool:
    return db.run("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
                  int(time.time() * 1000), key_id, user_id).rowcount > 0


def verify_key(key: str):
    """Returns {"id", "userId"} for a valid, non-revoked key, else None."""
    if not isinstance(key, str) or not key.startswith("lum_") or len(key) > 100:
        return None
    r = db.one("SELECT id,user_id FROM api_keys WHERE hash = ? AND revoked_at IS NULL", _hash(key))
    if not r:
        return None
    db.run("UPDATE api_keys SET last_used_at = ? WHERE id = ?", int(time.time() * 1000), r["id"])
    return {"id": r["id"], "userId": r["user_id"]}
