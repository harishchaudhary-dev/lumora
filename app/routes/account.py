import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from .. import auth, chats
from ..auth import require_user
from ..errors import ApiError
from ..providers import provider_name
from ..ratelimit import rate_limit
from ..settings import get_settings
from ..util import json_body

router = APIRouter(dependencies=[Depends(require_user)])
limiter = rate_limit(8, "Too many attempts. Please wait a minute.", key=lambda r: r.state.user["id"])


@router.get("")
def info(request: Request):
    return {**auth.account_info(request.state.user["id"]), "engine": provider_name}


@router.patch("")
async def rename(request: Request):
    return {"name": auth.update_name(request.state.user["id"], (await json_body(request)).get("name"))}


@router.post("/password", dependencies=[Depends(limiter)])
async def password(request: Request):
    b = await json_body(request)
    user = request.state.user
    auth.change_password(user["id"], b.get("current"), b.get("next"))
    res = JSONResponse({"ok": True})
    auth.start_session(res, user)          # keep this device signed in; every other device is signed out
    return res


@router.post("/sign-out-everywhere")
def sign_out_everywhere(request: Request):
    user = request.state.user
    auth.revoke_other_sessions(user["id"])
    res = JSONResponse({"ok": True})
    auth.start_session(res, user)
    return res


@router.get("/export")
def export(request: Request):
    uid = request.state.user["id"]
    data = {"exportedAt": datetime.now(timezone.utc).isoformat(), "account": auth.account_info(uid),
            "instructions": get_settings(uid), "chats": chats.export_all(uid)}
    return Response(json.dumps(data, indent=2, ensure_ascii=False), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="lumora-export.json"'})


@router.delete("/chats")
def delete_chats(request: Request):
    return {"deleted": chats.delete_all_chats(request.state.user["id"])}


@router.delete("", dependencies=[Depends(limiter)])
async def delete_account(request: Request):
    user = request.state.user
    if str((await json_body(request)).get("confirm") or "").strip().lower() != user["email"]:
        raise ApiError("Type your email address to confirm.")
    auth.delete_user(user["id"])
    res = JSONResponse({"ok": True})
    auth.end_session(res)
    return res
