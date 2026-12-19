import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
export const PUBLIC_DIR = path.join(ROOT, "public");
export const VIEWS_DIR = path.join(ROOT, "views");
fs.mkdirSync(DATA_DIR, { recursive: true });

// Session-signing secret: env var wins, otherwise generated once and kept in data/.
function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, "secret.key");
  try { return fs.readFileSync(file, "utf8").trim(); } catch {}
  const s = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

export const config = {
  port: process.env.PORT || 3000,
  rateLimitPerMin: Number(process.env.RATE_LIMIT_PER_MIN || 20),
  sessionSecret: loadSecret(),
  appUrl: (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ""),
  google: { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET },
  github: { id: process.env.GITHUB_CLIENT_ID, secret: process.env.GITHUB_CLIENT_SECRET },
  sessionDays: 7,
  secureCookie: process.env.NODE_ENV === "production",
  gemini: {
    key: process.env.GEMINI_API_KEY,
    // Tried in order; a model that errors or stalls falls through to the next one.
    models: [
      ...(process.env.GEMINI_MODELS || "gemini-3.8-flash,gemini-3-flash-preview,gemini-3.1-flash-lite,gemini-3.5-flash-lite")
        .split(",").map(s => s.trim()).filter(Boolean)
    ]
  },
  claudeModel: process.env.LUMORA_MODEL || "claude-opus-5-5"
};
