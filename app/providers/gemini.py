"""Google Gemini over REST (SSE) with a model fallback chain, per-model cooldowns and plugin (function-calling) rounds.

`stream()` is an async generator of events:
    ("text", str)                    a piece of the reply
    ("tool", {"label", "note"})      a plugin is being used
    ("done", {"refused", "model"})   always last
"""
import asyncio
import codecs
import json
import re
import time

import anyio
import httpx

from ..config import config

RETRIABLE = {404, 429, 500, 503}
MAX_TOOL_ROUNDS = 4
_cooldown: dict[str, float] = {}      # model -> time until which it is skipped


class GeminiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _cooling(model: str) -> bool:
    return _cooldown.get(model, 0) > time.time()


def _penalize(model: str, status: int | None, message: str) -> None:
    ms = 2 * 60                                              # overloaded / stalled: retry in 2 minutes
    if status == 404:
        ms = 24 * 3600                                       # model not available to this key
    elif status == 429:                                      # quota: honour Google's retryDelay (capped at 6 h)
        m = re.search(r'"retryDelay":\s*"(\d+)s"', message or "")
        ms = min((int(m.group(1)) if m else 3600) + 5, 6 * 3600)
    _cooldown[model] = time.time() + ms


class _Conn:
    def __init__(self, client, resp, it, first):
        self.client, self.resp, self.it, self.first = client, resp, it, first

    async def close(self):
        with anyio.CancelScope(shield=True):                  # still runs when the browser disconnected
            await self.resp.aclose()
            await self.client.aclose()


async def _open(model: str, body: dict, first_byte_s: float) -> _Conn:
    client = httpx.AsyncClient(timeout=httpx.Timeout(None, connect=10))
    resp = None
    try:
        req = client.build_request(
            "POST", f"https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse",
            headers={"x-goog-api-key": config.gemini_key}, json=body)
        resp = await asyncio.wait_for(client.send(req, stream=True), first_byte_s)
        if resp.status_code != 200:
            raise GeminiError(resp.status_code, (await resp.aread()).decode("utf-8", "replace"))
        it = resp.aiter_bytes().__aiter__()
        try:
            first = await asyncio.wait_for(it.__anext__(), first_byte_s)
        except StopAsyncIteration:
            first = None
        return _Conn(client, resp, it, first)
    except BaseException:
        with anyio.CancelScope(shield=True):
            if resp is not None:
                await resp.aclose()
            await client.aclose()
        raise


async def stream(system: str, messages: list[dict], gen: dict | None = None, tools: list | None = None):
    gen = gen or {}
    tools = tools or []
    contents = [{"role": "model" if m["role"] == "assistant" else "user",
                 "parts": [{"text": m["content"]}, *({"inlineData": {"mimeType": f["mime"], "data": f["data"]}} for f in m.get("files", []))]}
                for m in messages]
    gen_cfg = {"temperature": gen.get("temperature", 0.4), "maxOutputTokens": 16384}
    first_byte = 45 if gen.get("thinking") == "high" else 30
    by_name = {t.declaration["name"]: t for t in tools}
    decls = {"tools": [{"functionDeclarations": [t.declaration for t in tools]}]} if tools else {}

    async def connect(use_tools: bool):
        """Opens a stream on the best healthy model (falling through the chain on overload/quota)."""
        base = {"systemInstruction": {"parts": [{"text": system}]}, "contents": contents, **(decls if use_tools else {})}
        tuned = {**base, "generationConfig": {**gen_cfg, "thinkingConfig": {"thinkingLevel": gen["thinking"]}} if gen.get("thinking") else gen_cfg}
        plain = {**base, "generationConfig": gen_cfg}
        live = [m for m in config.gemini_models if not _cooling(m)]
        last = None
        for model in live or config.gemini_models:
            try:
                try:
                    return await _open(model, tuned, first_byte), model
                except GeminiError as e:
                    if e.status == 400 and tuned != plain:      # model rejects the tuning options
                        return await _open(model, plain, first_byte), model
                    raise
            except GeminiError as e:
                last = e
                if e.status not in RETRIABLE:
                    raise                                       # 400/401/403: another model won't help
                _penalize(model, e.status, str(e))
                print(f"gemini {model} unavailable ({e.status}); skipping it for a while")
            except (asyncio.TimeoutError, httpx.HTTPError) as e:
                last = e
                _penalize(model, None, "")
                print(f"gemini {model} unavailable ({type(e).__name__}); skipping it for a while")
        raise last or RuntimeError("No Gemini model available.")

    used = None
    for rnd in range(MAX_TOOL_ROUNDS + 1):
        conn, used = await connect(bool(tools) and rnd < MAX_TOOL_ROUNDS)
        dec = codecs.getincrementaldecoder("utf-8")("replace")
        model_parts, calls, buf = [], [], ""
        try:
            chunks = [conn.first] if conn.first is not None else []
            while True:
                for chunk in chunks:
                    buf += dec.decode(chunk)
                    *lines, buf = buf.split("\n")
                    for line in lines:
                        if not line.startswith("data:"):
                            continue
                        try:
                            j = json.loads(line[5:])
                        except ValueError:
                            continue
                        cands = j.get("candidates") or [{}]
                        for p in (cands[0].get("content") or {}).get("parts") or []:
                            if "functionCall" in p:
                                calls.append(p); model_parts.append(p)
                            elif p.get("text") and not p.get("thought"):
                                model_parts.append(p)
                                yield "text", p["text"]
                try:
                    chunks = [await conn.it.__anext__()]
                except StopAsyncIteration:
                    break
        finally:
            await conn.close()
        if not calls:
            break

        # run the requested plugins, then let the model continue with their results
        contents.append({"role": "model", "parts": model_parts})
        results = []
        for p in calls:
            fc = p["functionCall"]
            t, args = by_name.get(fc["name"]), fc.get("args") or {}
            if not t:
                results.append({"functionResponse": {"name": fc["name"], "response": {"error": "Unknown tool."}}})
                continue
            yield "tool", {"label": t.label, "note": t.note(args)}
            results.append({"functionResponse": {"name": t.declaration["name"], "response": await t.run(args)}})
        contents.append({"role": "user", "parts": results})
    yield "done", {"refused": False, "model": used}
