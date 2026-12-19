"""Accounts: scrypt passwords, Google/GitHub users, signed session cookie. Password hashes and cookies use the same
formats as the earlier Node version, so existing accounts and sessions keep working."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import time
import uuid

from fastapi import Request, Response

from . import db
from .config import config
from .errors import ApiError

COOKIE = "lumora_session"
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
_DUMMY_SALT = secrets.token_bytes(16)  # keeps login timing equal for unknown emails


def _scrypt(pw: str, salt: bytes) -> bytes:
    return hashlib.scrypt(pw.encode(), salt=salt, n=16384, r=8, p=1, dklen=64, maxmem=64 * 1024 * 1024)


def _pub(u: dict) -> dict:
    return {"id": u["id"], "name": u["name"], "email": u["email"]}


def _by_email(email: str):
    return db.one("SELECT * FROM users WHERE email = ?", email)


def _by_id(uid: str):
    return db.one("SELECT * FROM users WHERE id = ?", uid)


def register(name, email, password) -> dict:
    name = str(name or "").strip()
    email = str(email or "").strip().lower()
    password = str(password or "")
    if not name or len(name) > 60:
        raise ApiError("Please enter your name (max 60 characters).")
    if not EMAIL_RE.match(email) or len(email) > 120:
        raise ApiError("Please enter a valid email address.")
    if len(password) < 8 or len(password) > 128:
        raise ApiError("Password must be 8–128 characters.")
    if _by_email(email):
        raise ApiError("An account with this email already exists.", 409)
    salt = secrets.token_bytes(16)
    user = {"id": str(uuid.uuid4()), "name": name, "email": email}
    try:
        db.run("INSERT INTO users (id,name,email,salt,hash,created_at) VALUES (?,?,?,?,?,?)",
               user["id"], name, email, salt.hex(), _scrypt(password, salt).hex(), int(time.time() * 1000))
    except Exception:  # UNIQUE race
        raise ApiError("An account with this email already exists.", 409)
    return user


def login(email, password) -> dict:
    email = str(email or "").strip().lower()
    password = str(password or "")[:128]
    u = _by_email(email)
    has_pw = bool(u and u["salt"] and u["hash"])
    h = _scrypt(password, bytes.fromhex(u["salt"]) if has_pw else _DUMMY_SALT)
    if not has_pw or not hmac.compare_digest(h, bytes.fromhex(u["hash"])):
        raise ApiError("Incorrect email or password, or this account uses Google/GitHub sign-in.", 401)
    return _pub(u)


def oauth_user(provider: str, subject: str, email: str, name: str | None) -> dict:
    """Only called with an email the provider has verified."""
    email = email.strip().lower()
    link = db.one("SELECT user_id FROM identities WHERE provider = ? AND sub = ?", provider, subject)
    u = _by_id(link["user_id"]) if link else _by_email(email)
    if u:
        db.run("INSERT OR IGNORE INTO identities (provider,sub,user_id) VALUES (?,?,?)", provider, subject, u["id"])
        # the provider just proved ownership of this email, so any earlier (unverified) password is dropped
        db.run("UPDATE users SET salt = NULL, hash = NULL WHERE id = ?", u["id"])
        return _pub(u)
    u = {"id": str(uuid.uuid4()), "name": str(name or email.split("@")[0])[:60], "email": email}
    with db.tx() as c:
        c.execute("INSERT INTO users (id,name,email,created_at) VALUES (?,?,?,?)", (u["id"], u["name"], u["email"], int(time.time() * 1000)))
        c.execute("INSERT INTO identities (provider,sub,user_id) VALUES (?,?,?)", (provider, subject, u["id"]))
    return u


# ---------- signed session cookie (stateless, HMAC-SHA256) ----------
def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _sign(data: str) -> str:
    return _b64(hmac.new(config.session_secret.encode(), data.encode(), hashlib.sha256).digest())


def start_session(res: Response, user: dict) -> None:
    exp = int(time.time() * 1000) + config.session_days * 864_000_00
    row = _by_id(user["id"])
    payload = _b64(json.dumps({"id": user["id"], "exp": exp, "sv": row["sv"] if row else 0}, separators=(",", ":")).encode())
    flags = ["HttpOnly", "SameSite=Lax", "Path=/", f"Max-Age={config.session_days * 86400}"]
    if config.secure_cookie:
        flags.append("Secure")
    res.headers.append("set-cookie", f"{COOKIE}={payload}.{_sign(payload)}; {'; '.join(flags)}")


def end_session(res: Response) -> None:
    res.headers.append("set-cookie", f"{COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")


def current_user(request: Request) -> dict | None:
    raw = request.cookies.get(COOKIE)
    if not raw or "." not in raw:
        return None
    payload, _, sig = raw.partition(".")
    if not payload or not sig or not hmac.compare_digest(_sign(payload), sig):
        return None
    try:
        d = json.loads(_unb64(payload))
        if not d["exp"] > time.time() * 1000:
            return None
        u = _by_id(d["id"])
        return _pub(u) if u and u["sv"] == d.get("sv", 0) else None  # a bumped version revokes every older session
    except Exception:
        return None


def require_user(request: Request) -> dict:
    """FastAPI dependency for API routes."""
    u = current_user(request)
    if not u:
        raise ApiError("Please sign in.", 401)
    request.state.user = u
    return u


# ---------- account management (profile page) ----------
def account_info(user_id: str) -> dict:
    u = _by_id(user_id)
    providers = [r["provider"] for r in db.all_("SELECT DISTINCT provider FROM identities WHERE user_id = ?", user_id)]
    n = lambda sql: db.one(sql, user_id)["n"]  # noqa: E731
    return {
        "id": u["id"], "name": u["name"], "email": u["email"], "createdAt": u["created_at"],
        "hasPassword": bool(u["salt"] and u["hash"]), "providers": providers,
        "stats": {
            "chats": n("SELECT COUNT(*) n FROM chats WHERE user_id = ?"),
            "messages": n("SELECT COUNT(*) n FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = ?)"),
        },
    }


def update_name(user_id: str, name) -> str:
    name = re.sub(r"\s+", " ", str(name or "")).strip()
    if not name or len(name) > 60:
        raise ApiError("Please enter a name (max 60 characters).")
    db.run("UPDATE users SET name = ? WHERE id = ?", name, user_id)
    return name


def change_password(user_id: str, current, new) -> None:
    """Changes (or, for social-login accounts, sets) the password. `current` is required when one exists."""
    u = _by_id(user_id)
    new = str(new or "")
    if len(new) < 8 or len(new) > 128:
        raise ApiError("New password must be 8–128 characters.")
    if u["salt"] and u["hash"]:
        h = _scrypt(str(current or "")[:128], bytes.fromhex(u["salt"]))
        if not hmac.compare_digest(h, bytes.fromhex(u["hash"])):
            raise ApiError("Your current password is incorrect.", 401)
    salt = secrets.token_bytes(16)
    # also signs out other devices
    db.run("UPDATE users SET salt = ?, hash = ?, sv = sv + 1 WHERE id = ?", salt.hex(), _scrypt(new, salt).hex(), user_id)


def revoke_other_sessions(user_id: str) -> None:
    db.run("UPDATE users SET sv = sv + 1 WHERE id = ?", user_id)


def delete_user(user_id: str) -> bool:
    return db.run("DELETE FROM users WHERE id = ?", user_id).rowcount > 0
