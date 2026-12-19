"""Public Lumora API, authenticated with `Authorization: Bearer lum_...`. Stateless: the caller sends the
conversation, nothing is stored. CORS headers are added in main.py (bearer tokens, not cookies, so any origin is safe)."""
import asyncio
import re

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse

from ..apikeys import verify_key
from ..attachments import parse_attachments, text_block
from ..config import config
from ..errors import ApiError
from ..modes import ANALYSIS_PROMPT, BASE_PROMPT, MODES
from ..plugins import plugin_list, tools_for
from ..providers import provider, provider_name
from ..ratelimit import rate_limit
from ..util import json_body

MAX_TURNS, MAX_CHARS = 30, 8000


class V1Error(Exception):
    def __init__(self, status: int, type_: str, message: str):
        super().__init__(message)
        self.status, self.type, self.message = status, type_, message


def _auth(request: Request) -> None:
    m = re.match(r"^Bearer\s+(\S+)$", request.headers.get("authorization", ""), re.I)
    key = verify_key(m.group(1)) if m else None
    if not key:
        raise V1Error(401, "authentication_error", "Missing or invalid API key. Send 'Authorization: Bearer lum_...'.")
    request.state.api_key = key


_limit = rate_limit(config.rate_limit_per_min, "Rate limit exceeded. Please wait a minute.",
                    key=lambda r: r.state.api_key["id"], error=lambda s, m: V1Error(s, "rate_limit_error", m))
router = APIRouter(dependencies=[Depends(_auth), Depends(_limit)])


@router.get("/plugins")
def plugins():
    return plugin_list()


@router.get("/modes")
def modes():
    return {"modes": [{"id": k, "label": m["label"]} for k, m in MODES.items()]}


@router.post("/chat")
async def chat(request: Request):
    """{message} or {messages:[{role,content}]} (last must be from the user); optional mode, stream, files, texts, plugins."""
    body = await json_body(request)
    mode = body.get("mode") if body.get("mode") in MODES else "general"

    if isinstance(body.get("messages"), list):
        if not body["messages"] or len(body["messages"]) > MAX_TURNS:
            raise V1Error(400, "invalid_request", f"'messages' must have 1-{MAX_TURNS} items.")
        messages = [{"role": "assistant" if isinstance(m, dict) and m.get("role") == "assistant" else "user",
                     "content": str((m or {}).get("content") or "" if isinstance(m, dict) else "")[:MAX_CHARS]} for m in body["messages"]]
    elif isinstance(body.get("message"), str):
        messages = [{"role": "user", "content": body["message"][:MAX_CHARS]}]
    else:
        raise V1Error(400, "invalid_request", "Provide 'message' (string) or 'messages' (array).")
    if messages[0]["role"] != "user" or messages[-1]["role"] != "user":
        raise V1Error(400, "invalid_request", "The conversation must start and end with a user message.")

    try:
        att = await asyncio.to_thread(parse_attachments, body)
    except ApiError as e:
        raise V1Error(400, "invalid_request", e.message)
    last = messages[-1]
    for t in att["texts"]:
        last["content"] += text_block(t["name"], t["text"], t["limit"], t["note"])
    if att["files"]:
        last["files"] = att["files"]
    if not last["content"].strip():
        last["content"] = "Please look at the attached file(s)."

    has_att = att["files"] or att["texts"]
    system = f"{BASE_PROMPT}\n\nCurrent mode: {MODES[mode]['prompt']}" + (f"\n\n{ANALYSIS_PROMPT}" if has_att else "")
    kwargs = dict(system=system, messages=messages, gen=MODES[mode]["gen"], tools=tools_for(body.get("plugins")))

    if body.get("stream") is True:
        async def sse():
            try:
                async for kind, val in provider.stream(**kwargs):
                    if kind == "text":
                        yield val
                    elif kind == "done" and val["refused"]:
                        yield "\n\n[refused]"
            except (asyncio.CancelledError, GeneratorExit):
                raise
            except Exception as e:
                print("v1 stream error:", type(e).__name__, e)
                yield "\n\n[upstream_error]"
        return StreamingResponse(sse(), media_type="text/plain; charset=utf-8", headers={"Cache-Control": "no-cache"})

    reply, meta = "", {}
    try:
        async for kind, val in provider.stream(**kwargs):
            if kind == "text":
                reply += val
            elif kind == "done":
                meta = val
    except Exception as e:
        print("v1 chat error:", type(e).__name__, e)
        raise V1Error(502, "upstream_error", "The AI provider failed. Please try again.")
    return JSONResponse({"mode": mode, "model": meta.get("model") or provider_name, "reply": reply, "refused": bool(meta.get("refused"))})


@router.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def not_found(path: str):
    raise V1Error(404, "not_found", "Unknown endpoint. See GET /v1/modes and POST /v1/chat.")
