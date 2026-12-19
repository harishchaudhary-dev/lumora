# Lumora

Multilingual AI assistant with specialist modes (General, Software Engineer, Writer, Tutor, Career & Jobs, Business,
Document & Data Analyst, Data & Math). Accounts (email, Google, GitHub), saved chat history, file/image/PDF analysis,
camera, voice chat. API keys stay on the server.

## Lumora 2.0 features

- **Stop generating** (button or `Esc`): halts the model and keeps the partial answer.
- **Regenerate** the last reply, **copy**, and **read aloud**.
- **Pin chats** to the top of the sidebar; **export** any chat as Markdown.
- **Prompt library**: 20 expert prompts (coding, data, writing, career, learning, business).
- **Custom instructions**: tell Lumora about yourself and how to answer; applied to every app chat.
- **Per-mode tuning**: deep reasoning and low temperature for code and data, more freedom for writing.
- **Model failover**: a chain of Gemini models with automatic cooldown (`GEMINI_MODELS` in `.env` overrides it).
- **Profile & settings** (click your name in the sidebar): profile, preferences (theme, text size, default mode, voice language, Enter-to-send), personalization, plugins, data & security (change password, export data, delete chats, delete account), shortcuts, about.
- **Plugins**: calculator, date & time, web page reader, Wikipedia, currency converter.
- Shortcuts: `Ctrl+K` search, `Ctrl+Shift+O` new chat, `Esc` stop or close.

## Run locally
    npm install
    copy .env.example .env     # then edit .env
    npm start                  # builds the Tailwind CSS, then serves http://localhost:3000

Requires Node 22.13+ (uses the built-in `node:sqlite`).
For development: `npm run dev` (server auto-restart) and `npm run dev:css` (Tailwind watch) in two terminals.

AI provider (set one in `.env`):
- `GEMINI_API_KEY` (free key at https://aistudio.google.com/apikey). `GEMINI_MODEL` / `GEMINI_FALLBACK_MODELS` are optional.
- otherwise Claude: `ANTHROPIC_API_KEY`, or `ant auth login`.

## Structure
    src/
      server.js            app entry: pages, static files, routes
      config.js            env, paths, session secret
      db.js                SQLite schema (users, identities, chats, messages, attachments) + users.json import
      auth.js              password (scrypt) + OAuth users, signed session cookie, requireAuth
      oauth.js             Google / GitHub sign-in
      chats.js             chat repository (create/list/search/rename/delete, context builder)
      analyze.js           exact CSV profiling (totals, means, group-by) sent to the model
      modes.js             assistant modes + prompts
      ratelimit.js         small rate limiter
      apikeys.js           Lumora API keys (hashed)
      routes/              auth.js, chat.js (streaming), history.js (chats + attachments), keys.js, v1.js (public API)
      providers/           gemini.js (model fallback + timeout), claude.js, index.js
      styles/input.css     Tailwind v4 entry (build output: public/css/styles.css, git-ignored)
    views/                 app.html, login.html  (Tailwind utility classes)
    public/js/             app.js, markdown.js, attachments.js (files + camera), voice.js, login.js
    public/icons.svg       icon sprite
    data/                  lumora.db (created at runtime, git-ignored)

## Lumora API
Signed-in users create keys (`lum_...`) under the key icon in the sidebar. Keys are shown once and stored only as a hash.

    curl http://localhost:3000/v1/chat \
      -H "Authorization: Bearer lum_YOUR_KEY" -H "Content-Type: application/json" \
      -d '{"message": "Explain recursion in one sentence", "mode": "tutor"}'

- `POST /v1/chat`: `message` or `messages[]`, optional `mode`, `stream: true`, `files[]` (images/PDF, base64), `texts[]` (CSV/code/text).
  Stateless: nothing is saved. Replies `{ mode, model, reply, refused }`.
- `GET /v1/modes`: lists modes.
- Errors: `{ "error": { "type", "message" } }` (401 bad key, 400 invalid request, 429 rate limit, 502 upstream).
- Rate limit: `RATE_LIMIT_PER_MIN` per key. CORS is open for `/v1` since it uses bearer tokens, not cookies.
- Calls use the server's AI key, so usage is billed to whoever owns that key.

## Data
Everything is in one SQLite file, `data/lumora.db`: users, linked Google/GitHub identities, chats, messages and
attachments. Passwords are scrypt-hashed; sessions are HMAC-signed HttpOnly cookies (7 days). Each user can only
read their own chats. To scale beyond one server, replace `db.js` / `chats.js` / `auth.js` queries with Postgres or
Firestore; the routes don't touch SQL.

## Deploy
`docker build -t lumora .` then run with `-v lumora-data:/app/data -p 3000:3000` and set the API key,
`SESSION_SECRET`, `APP_URL`, and OAuth credentials as secrets. Back up the data volume.

## Before going public
- Privacy Policy and Terms (GDPR/CCPA), data-export and account-deletion.
- Email verification and password reset; billing if you charge users.
- Shared rate limiting (Redis/Cloudflare) when running several servers.
