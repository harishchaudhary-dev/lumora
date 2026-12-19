import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR } from "./config.js";

// Single SQLite database (built into Node). Everything else talks to it through small repository modules,
// so swapping it for Postgres/Firestore later only touches those modules.
export const db = new DatabaseSync(path.join(DATA_DIR, "lumora.db"));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL UNIQUE,
  salt       TEXT,                       -- NULL for social-login-only accounts
  hash       TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL,
  sub      TEXT NOT NULL,
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, sub)
);

CREATE TABLE IF NOT EXISTS chats (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'general',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, id);

CREATE TABLE IF NOT EXISTS attachments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('file','text')),
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  data       TEXT NOT NULL               -- base64 for files, the prepared text block for text files
);
CREATE INDEX IF NOT EXISTS idx_att_msg ON attachments (message_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  prefix       TEXT NOT NULL,             -- first characters, shown in the UI to tell keys apart
  hash         TEXT NOT NULL UNIQUE,      -- sha256 of the key; the key itself is never stored
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_keys_user ON api_keys (user_id);
`);

/* Additive migrations (safe to run on an existing database). */
const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some(r => r.name === c);
if (!hasCol("chats", "pinned")) db.exec("ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
if (!hasCol("users", "sv")) db.exec("ALTER TABLE users ADD COLUMN sv INTEGER NOT NULL DEFAULT 0");   // bumped to sign out every device
if (!hasCol("users", "settings")) db.exec("ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'");

export function tx(fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

/* One-time import of the earlier data/users.json store. */
const legacy = path.join(DATA_DIR, "users.json");
if (fs.existsSync(legacy) && db.prepare("SELECT COUNT(*) n FROM users").get().n === 0) {
  try {
    const old = JSON.parse(fs.readFileSync(legacy, "utf8"));
    tx(() => {
      for (const u of old) {
        db.prepare("INSERT OR IGNORE INTO users (id,name,email,salt,hash,created_at) VALUES (?,?,?,?,?,?)")
          .run(u.id, u.name, u.email, u.salt ?? null, u.hash ?? null, Date.parse(u.createdAt) || Date.now());
        for (const i of u.identities || [])
          db.prepare("INSERT OR IGNORE INTO identities (provider,sub,user_id) VALUES (?,?,?)").run(i.provider, i.sub, u.id);
      }
    });
    fs.renameSync(legacy, legacy + ".migrated");
    console.log(`Imported ${old.length} user(s) from users.json into SQLite.`);
  } catch (e) { console.error("users.json import failed:", e.message); }
}
