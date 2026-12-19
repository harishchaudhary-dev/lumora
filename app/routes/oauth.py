"""Google / GitHub sign-in (authorization-code flow with a state cookie)."""
import hmac
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse

from .. import auth
from ..config import config

STATE_COOKIE = "lumora_oauth"
router = APIRouter()


async def _google(code: str, redirect_uri: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as c:
        t = await c.post("https://oauth2.googleapis.com/token", data={
            "code": code, "client_id": config.google["id"], "client_secret": config.google["secret"],
            "redirect_uri": redirect_uri, "grant_type": "authorization_code"})
        t.raise_for_status()
        p = await c.get("https://openidconnect.googleapis.com/v1/userinfo", headers={"Authorization": f"Bearer {t.json()['access_token']}"})
        p.raise_for_status()
        p = p.json()
    if not p.get("email") or p.get("email_verified") is not True:
        raise ValueError("Google email not verified")
    return {"subject": str(p["sub"]), "email": p["email"], "name": p.get("name")}


async def _github(code: str, redirect_uri: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as c:
        t = await c.post("https://github.com/login/oauth/access_token", headers={"Accept": "application/json"}, json={
            "code": code, "client_id": config.github["id"], "client_secret": config.github["secret"], "redirect_uri": redirect_uri})
        t.raise_for_status()
        token = t.json().get("access_token")
        if not token:
            raise ValueError("GitHub token exchange failed")
        h = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "User-Agent": "lumora"}
        user = (await c.get("https://api.github.com/user", headers=h)).json()
        emails = (await c.get("https://api.github.com/user/emails", headers=h)).json()
    e = next((x for x in emails if x.get("primary") and x.get("verified")), None) or next((x for x in emails if x.get("verified")), None)
    if not e:
        raise ValueError("GitHub account has no verified email")
    return {"subject": str(user["id"]), "email": e["email"], "name": user.get("name") or user.get("login")}


PROVIDERS = {
    "google": {"creds": lambda: config.google, "auth_url": "https://accounts.google.com/o/oauth2/v2/auth",
               "params": {"scope": "openid email profile", "prompt": "select_account"}, "profile": _google},
    "github": {"creds": lambda: config.github, "auth_url": "https://github.com/login/oauth/authorize",
               "params": {"scope": "read:user user:email"}, "profile": _github},
}


def _ready(p) -> bool:
    c = p["creds"]()
    return bool(c["id"] and c["secret"])


def _callback_url(name: str) -> str:
    return f"{config.app_url}/api/auth/{name}/callback"


def _redirect(url: str, clear_state: bool = False) -> RedirectResponse:
    res = RedirectResponse(url, status_code=302)
    if clear_state:
        res.headers.append("set-cookie", f"{STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0")
    return res


@router.get("/providers")
def providers():
    return {k: _ready(p) for k, p in PROVIDERS.items()}


@router.get("/{name}/start")
def start(name: str):
    p = PROVIDERS.get(name)
    if not p:
        return _redirect("/login?error=oauth_failed")
    if not _ready(p):
        return _redirect(f"/login?error={name}_not_configured")
    state = secrets.token_hex(16)
    q = urlencode({"client_id": p["creds"]()["id"], "redirect_uri": _callback_url(name), "response_type": "code", "state": state, **p["params"]})
    res = _redirect(f"{p['auth_url']}?{q}")
    res.headers.append("set-cookie", f"{STATE_COOKIE}={state}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600{'; Secure' if config.secure_cookie else ''}")
    return res


@router.get("/{name}/callback")
async def callback(name: str, request: Request):
    p = PROVIDERS.get(name)
    if not p or not _ready(p):
        return _redirect("/login?error=oauth_failed")
    expected = request.cookies.get(STATE_COOKIE, "")
    got = request.query_params.get("state", "")
    if request.query_params.get("error"):
        return _redirect("/login?error=oauth_denied", True)
    if not expected or not hmac.compare_digest(expected.encode(), got.encode()):
        return _redirect("/login?error=oauth_failed", True)
    try:
        prof = await p["profile"](request.query_params.get("code", ""), _callback_url(name))
        user = auth.oauth_user(name, prof["subject"], prof["email"], prof.get("name"))
    except Exception as e:
        print(f"{name} sign-in failed: {e}")
        return _redirect("/login?error=oauth_failed", True)
    res = _redirect("/", True)
    auth.start_session(res, user)
    return res
