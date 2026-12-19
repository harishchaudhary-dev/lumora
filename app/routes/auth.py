from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from .. import auth
from ..errors import ApiError
from ..ratelimit import rate_limit
from ..util import json_body

router = APIRouter()
limiter = rate_limit(10, "Too many attempts. Please wait a minute.")


def _with_session(user: dict) -> JSONResponse:
    res = JSONResponse({"user": user})
    auth.start_session(res, user)
    return res


@router.post("/signup", dependencies=[Depends(limiter)])
async def signup(request: Request):
    b = await json_body(request)
    return _with_session(auth.register(b.get("name"), b.get("email"), b.get("password")))


@router.post("/login", dependencies=[Depends(limiter)])
async def login(request: Request):
    b = await json_body(request)
    return _with_session(auth.login(b.get("email"), b.get("password")))


@router.post("/logout")
def logout():
    res = JSONResponse({"ok": True})
    auth.end_session(res)
    return res


@router.get("/me")
def me(request: Request):
    user = auth.current_user(request)
    if not user:
        raise ApiError("Not signed in.", 401)
    return {"user": user}
