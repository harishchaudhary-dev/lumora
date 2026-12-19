from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from .. import apikeys
from ..auth import require_user
from ..errors import ApiError
from ..util import json_body

# Key management for the signed-in user (session cookie). The keys themselves authenticate /v1/*.
router = APIRouter(dependencies=[Depends(require_user)])


@router.get("")
def list_keys(request: Request):
    return {"keys": apikeys.list_keys(request.state.user["id"])}


@router.post("")
async def create_key(request: Request):
    b = await json_body(request)
    return JSONResponse({"key": apikeys.create_key(request.state.user["id"], b.get("name"))}, status_code=201)


@router.delete("/{key_id}")
def revoke_key(key_id: str, request: Request):
    if not apikeys.revoke_key(request.state.user["id"], key_id):
        raise ApiError("Key not found.", 404)
    return {"ok": True}
