import time
from typing import Callable

from fastapi import Request

from .errors import ApiError


def rate_limit(max_: int, message: str, key: Callable[[Request], str] = lambda r: r.client.host if r.client else "?",
               error: Callable[[int, str], Exception] | None = None):
    """Small fixed-window limiter (swap for Redis/Cloudflare when running several servers). Use as a dependency."""
    state = {"start": time.monotonic(), "hits": {}}

    def check(request: Request):
        now = time.monotonic()
        if now - state["start"] >= 60:
            state["start"], state["hits"] = now, {}
        k = key(request)
        n = state["hits"][k] = state["hits"].get(k, 0) + 1
        if n > max_:
            raise (error(429, message) if error else ApiError(message, 429))

    return check
