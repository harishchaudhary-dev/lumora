import json
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .auth import current_user
from .config import PUBLIC_DIR, VIEWS_DIR, config
from .errors import ApiError
from .providers import provider_name
from .routes import account, auth as auth_routes, chat, history, keys, oauth, settings, v1

@asynccontextmanager
async def lifespan(_app):
    print(f"Lumora running on http://localhost:{config.port}")
    print(f"AI provider: {provider_name}")
    yield


app = FastAPI(title="Lumora", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

SECURITY = [(b"x-content-type-options", b"nosniff"), (b"x-frame-options", b"DENY"), (b"referrer-policy", b"same-origin")]
CORS = [(b"access-control-allow-origin", b"*"), (b"access-control-allow-headers", b"Authorization, Content-Type"),
        (b"access-control-allow-methods", b"GET, POST, OPTIONS"), (b"access-control-max-age", b"86400")]
BIG_BODY = ("/api/chat", "/v1")                      # attachments (images/PDFs) arrive as base64
MAX_BIG, MAX_SMALL = 28 * 1024 * 1024, 100 * 1024


class EdgeMiddleware:
    """Pure ASGI (keeps streaming and client-disconnect detection intact): security headers, /v1 CORS, body-size limits."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        is_v1 = path == "/v1" or path.startswith("/v1/")

        async def reply(status: int, payload: dict):
            headers = [(b"content-type", b"application/json"), *SECURITY, *(CORS if is_v1 else [])]
            await send({"type": "http.response.start", "status": status, "headers": headers})
            await send({"type": "http.response.body", "body": json.dumps(payload).encode()})

        if is_v1 and scope["method"] == "OPTIONS":
            await send({"type": "http.response.start", "status": 204, "headers": [*SECURITY, *CORS]})
            return await send({"type": "http.response.body", "body": b""})
        length = dict(scope["headers"]).get(b"content-length")
        limit = MAX_BIG if path in BIG_BODY or is_v1 else MAX_SMALL
        if length and length.isdigit() and int(length) > limit:
            return await reply(413, {"error": {"type": "invalid_request", "message": "Request too large."}} if is_v1 else {"error": "Request too large."})

        async def send_wrapped(msg):
            if msg["type"] == "http.response.start":
                msg["headers"] = [*msg.get("headers", []), *SECURITY, *(CORS if is_v1 else [])]
            await send(msg)

        await self.app(scope, receive, send_wrapped)


app.add_middleware(EdgeMiddleware)


@app.exception_handler(ApiError)
async def api_error(_req: Request, e: ApiError):
    return JSONResponse({"error": e.message}, status_code=e.status)


@app.exception_handler(v1.V1Error)
async def v1_error(_req: Request, e: v1.V1Error):
    return JSONResponse({"error": {"type": e.type, "message": e.message}}, status_code=e.status)


# ---- pages ----
@app.get("/login", include_in_schema=False)
def login_page(request: Request):
    return RedirectResponse("/") if current_user(request) else FileResponse(VIEWS_DIR / "login.html")


@app.get("/", include_in_schema=False)
def app_page(request: Request):
    return FileResponse(VIEWS_DIR / "app.html") if current_user(request) else RedirectResponse("/login")


@app.get("/health", include_in_schema=False)
def health():
    return PlainTextResponse("ok")


# ---- API ----
app.include_router(auth_routes.router, prefix="/api/auth")
app.include_router(oauth.router, prefix="/api/auth")
app.include_router(chat.router, prefix="/api")
app.include_router(history.router, prefix="/api")
app.include_router(keys.router, prefix="/api/keys")
app.include_router(settings.router, prefix="/api/settings")
app.include_router(account.router, prefix="/api/account")
app.include_router(v1.router, prefix="/v1")

# Public assets (css/js only: the app page itself is behind login)
app.mount("/", StaticFiles(directory=PUBLIC_DIR), name="public")


