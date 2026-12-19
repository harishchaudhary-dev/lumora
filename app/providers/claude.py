"""Claude via the Anthropic SDK (used only when GEMINI_API_KEY is not set). Requires `pip install anthropic`."""
from ..config import config

_client = None


def _blocks(m: dict):
    if not m.get("files"):
        return m["content"]
    out = []
    for f in m["files"]:
        kind = "document" if f["mime"] == "application/pdf" else "image"
        out.append({"type": kind, "source": {"type": "base64", "media_type": f["mime"], "data": f["data"]}})
    return [*out, {"type": "text", "text": m["content"]}]


async def stream(system: str, messages: list[dict], gen: dict | None = None, tools: list | None = None):
    global _client
    if _client is None:                                       # created lazily so the app starts without Anthropic credentials
        from anthropic import AsyncAnthropic
        _client = AsyncAnthropic()                            # reads ANTHROPIC_API_KEY
    async with _client.beta.messages.stream(
        model=config.claude_model, max_tokens=4096, thinking={"type": "adaptive"}, system=system,
        messages=[{"role": m["role"], "content": _blocks(m)} for m in messages],
        betas=["server-side-fallback-2026-07-01"],
        extra_body={"output_config": {"effort": "low"}, "fallbacks": "default"},
    ) as s:
        async for text in s.text_stream:
            yield "text", text
        final = await s.get_final_message()
    yield "done", {"refused": final.stop_reason == "refusal", "model": config.claude_model}
