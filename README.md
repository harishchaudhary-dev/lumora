# Lumora 2.0

Multilingual AI assistant with specialist modes (General, Software Engineer, Writer, Tutor, Career & Jobs, Business,
Document & Data Analyst, Data & Math). Accounts (email, Google, GitHub), saved chat history, file/image/PDF analysis,
camera, voice chat, plugins and a public API. API keys stay on the server.

The whole backend is **Python** (FastAPI + SQLite from the standard library). The browser UI is plain HTML + Tailwind CSS
with a small amount of JavaScript, which is the one thing a browser cannot run in Python.

## Run locally

    python -m venv .venv
    .venv\Scripts\activate            (macOS/Linux: source .venv/bin/activate)
    pip install -r requirements.txt
    copy .env.example .env            (then edit .env: at least GEMINI_API_KEY)
    python run.py                     # http://localhost:3000   (python run.py --reload while developing)

Needs Python 3.10+. AI provider (set one in `.env`):
- `GEMINI_API_KEY` (free key at https://aistudio.google.com/apikey). `GEMINI_MODELS` overrides the fallback chain.
- otherwise Claude: `pip install anthropic` and set `ANTHROPIC_API_KEY`.

After changing Tailwind classes in `views/` or `public/js/`, rebuild the CSS (the built file is committed):

    pip install -r requirements-dev.txt
    python build_css.py               # or: python build_css.py --watch

## Features

- Streaming chat with **stop**, **regenerate**, copy, read aloud, follow-up suggestions, pinned chats, Markdown export.
- **Plugins** the model can call: calculator, date & time, web page reader (blocks private addresses), Wikipedia, currency converter.
- **Prompt library**, **custom instructions**, response length / tone, per-mode tuning (deep reasoning for code and data).
- **Profile & settings**: preferences synced to your account, change password, sign out of all devices, export or delete your data.
- **Model failover**: a chain of Gemini models with automatic cooldown.
- Exact CSV profiling before the model sees a dataset; images, PDFs and text files; camera and voice.

## Structure

    run.py                   start the server (uvicorn)
    build_css.py             rebuild public/css/styles.css
    app/
      main.py                FastAPI app: pages, static files, middleware (security headers, /v1 CORS, size limits)
      config.py  db.py       settings from .env; SQLite schema + migrations
      auth.py  oauth.py      scrypt passwords, signed session cookie, Google/GitHub sign-in
      chats.py  settings.py  chat repository; synced preferences + personalization
      analyze.py  attachments.py   exact CSV profiling; upload validation
      modes.py  plugins.py   assistant modes + prompts; model-callable tools
      apikeys.py  ratelimit.py
      providers/             gemini.py (failover, tools, streaming), claude.py
      routes/                auth, oauth, chat (streaming), history, keys, settings, account, v1 (public API)
    views/                   app.html, login.html
    public/                  js/ (browser code), css/styles.css (built), icons.svg
    styles/input.css         Tailwind entry
    data/                    lumora.db (created at runtime, git-ignored)

## Lumora API

Signed-in users create keys (`lum_...`) under the key icon in the sidebar. Keys are shown once and stored only as a hash.

    curl http://localhost:3000/v1/chat \
      -H "Authorization: Bearer lum_YOUR_KEY" -H "Content-Type: application/json" \
      -d '{"message": "Explain recursion in one sentence", "mode": "tutor", "plugins": ["calculator"]}'

- `POST /v1/chat`: `message` or `messages[]`, optional `mode`, `stream: true`, `plugins[]`, `files[]` (images/PDF, base64),
  `texts[]` (CSV/code/text). Stateless: nothing is saved. Replies `{ mode, model, reply, refused }`.
- `GET /v1/modes`, `GET /v1/plugins`. Errors look like `{ "error": { "type", "message" } }`. CORS is open (Bearer tokens, not cookies).

## Deploy

Any host that runs Python or Docker works. The `Dockerfile` serves on `$PORT` behind a proxy.
Set the same variables as `.env` in the host's dashboard (never commit `.env`), and set `SESSION_SECRET` and `APP_URL`.
The database is a file in `data/`: use a persistent volume, or accounts and chats are lost whenever the host replaces the container.
