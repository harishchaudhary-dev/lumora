import asyncio
import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from .. import chats
from ..attachments import limits, parse_attachments, text_block
from ..auth import require_user
from ..config import config
from ..errors import ApiError
from ..modes import ANALYSIS_PROMPT, BASE_PROMPT, FOLLOWUPS_PROMPT, MODES
from ..plugins import plugin_list, tools_for
from ..providers import provider
from ..ratelimit import rate_limit
from ..settings import get_settings, instructions_prompt
from ..util import json_body

MAX_CHARS = 8000
router = APIRouter(dependencies=[Depends(require_user)])
limiter = rate_limit(config.rate_limit_per_min, "Too many requests. Please wait a minute.", key=lambda r: r.state.user["id"])


def _title(content: str, att: dict) -> str:
    first = (att["files"] or att["texts"] or [None])[0]
    return (re.sub(r"\s+", " ", content).strip() or (f"File: {first['name']}" if first else "New chat"))[:60]


@router.get("/modes")
def modes():
    return [{"id": k, "label": m["label"]} for k, m in MODES.items()]


@router.get("/attachment-types")
def attachment_types():
    return limits()


@router.get("/plugins")
def plugins():
    return plugin_list()


@router.post("/chat", dependencies=[Depends(limiter)])
async def chat(request: Request):
    user, body = request.state.user, await json_body(request)
    mode = body.get("mode") if body.get("mode") in MODES else "general"
    regen = body.get("regenerate") is True
    content = "" if regen else str(body.get("content") or "")[:MAX_CHARS]
    att = {"files": [], "texts": []} if regen else await asyncio.to_thread(parse_attachments, body)   # extraction can be CPU-heavy
    if not regen and not content.strip() and not att["files"] and not att["texts"]:
        raise ApiError("Message is empty.")

    if regen:
        chat_ = chats.get_chat(user["id"], str(body.get("chatId") or ""))
        if not chat_:
            raise ApiError("Chat not found.", 404)
        if chats.drop_last_reply(chat_["id"]) != "user":
            raise ApiError("Nothing to regenerate.")
        chats.set_mode(chat_["id"], mode)
    elif body.get("chatId"):
        chat_ = chats.get_chat(user["id"], str(body["chatId"]))
        if not chat_:
            raise ApiError("Chat not found.", 404)
        chats.set_mode(chat_["id"], mode)
    else:
        chat_ = chats.create_chat(user["id"], mode, _title(content, att))

    if not regen:
        chats.add_message(chat_["id"], "user", content, [
            *({"kind": "file", "name": f["name"], "mime": f["mime"], "data": f["data"]} for f in att["files"]),
            *({"kind": "text", "name": t["name"], "mime": "text/plain", "data": text_block(t["name"], t["text"], t["limit"], t["note"])} for t in att["texts"]),
        ])

    ctx = chats.context(chat_["id"])
    settings = get_settings(user["id"])
    has_att = att["files"] or att["texts"] or any(m.get("files") for m in ctx)
    system = (BASE_PROMPT + instructions_prompt(settings) + f"\n\nCurrent mode: {MODES[mode]['prompt']}"
              + (f"\n\n{ANALYSIS_PROMPT}" if has_att else "") + (f"\n\n{FOLLOWUPS_PROMPT}" if settings["prefs"]["followups"] else ""))
    tools = tools_for(body.get("plugins"))
    chat_id = chat_["id"]

    async def body_stream():
        reply, ok, aborted, refused = "", False, False, False
        try:
            async for kind, val in provider.stream(system=system, messages=ctx, gen=MODES[mode]["gen"], tools=tools):
                if kind == "text":
                    reply += val
                    yield val
                elif kind == "tool":
                    note = re.sub(r"[`\n]", " ", val["note"])
                    n = f"> Plugin · **{val['label']}**{f' · `{note}`' if note else ''}\n\n"
                    reply += n
                    yield n
                else:
                    refused = val["refused"]
            if refused:
                n = "\n\n_I can't help with that request._"
                reply += n
                yield n
            ok = True
        except (asyncio.CancelledError, GeneratorExit):
            aborted = True                      # "Stop" in the UI closes the connection: keep what was already written
            raise
        except Exception as e:
            print("chat error:", type(e).__name__, e)
            yield "\n\n[Service error. Please try again.]"
        finally:
            if aborted:
                reply = re.sub(r"<followups>[\s\S]*$", "", reply)
                reply = re.sub(r"<f[a-z]*$", "", reply).rstrip()
            if (ok or aborted) and reply.strip():
                chats.add_message(chat_id, "assistant", reply)

    return StreamingResponse(body_stream(), media_type="text/plain; charset=utf-8", headers={
        "Cache-Control": "no-cache", "X-Chat-Id": chat_id, "X-Chat-Title": quote(chat_["title"], safe="!'()*-._~")})
