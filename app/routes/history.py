import base64
import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import chats
from ..auth import require_user
from ..errors import ApiError
from ..util import json_body

router = APIRouter(dependencies=[Depends(require_user)])


@router.get("/chats")
def list_chats(request: Request, q: str = ""):
    return {"chats": chats.list_chats(request.state.user["id"], q)}


@router.get("/chats/{chat_id}")
def get_chat(chat_id: str, request: Request):
    chat = chats.get_chat(request.state.user["id"], chat_id)
    if not chat:
        raise ApiError("Chat not found.", 404)
    return {"chat": chat, "messages": chats.transcript(chat["id"])}


@router.patch("/chats/{chat_id}")
async def patch_chat(chat_id: str, request: Request):
    uid, b = request.state.user["id"], await json_body(request)
    if isinstance(b.get("pinned"), bool):
        if not chats.set_pinned(uid, chat_id, b["pinned"]):
            raise ApiError("Chat not found.", 404)
        return {"ok": True}
    title = re.sub(r"\s+", " ", str(b.get("title") or "")).strip()[:80]
    if not title:
        raise ApiError("Title can't be empty.")
    if not chats.rename_chat(uid, chat_id, title):
        raise ApiError("Chat not found.", 404)
    return {"ok": True, "title": title}


@router.delete("/chats/{chat_id}")
def delete_chat(chat_id: str, request: Request):
    if not chats.delete_chat(request.state.user["id"], chat_id):
        raise ApiError("Chat not found.", 404)
    return {"ok": True}


@router.get("/attachments/{att_id}")
def attachment(att_id: int, request: Request):
    """Serves a stored attachment (image preview / PDF) to its owner only."""
    a = chats.get_attachment(request.state.user["id"], att_id)
    if not a or a["kind"] != "file":
        return Response(status_code=404)
    disp = "inline" if a["mime"].split("/")[0] in ("image", "audio", "video") else "attachment"
    return Response(base64.b64decode(a["data"]), media_type=a["mime"], headers={
        "Content-Disposition": f"{disp}; filename*=UTF-8''{quote(a['name'])}", "Cache-Control": "private, max-age=86400"})
