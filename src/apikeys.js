import crypto from "node:crypto";
import { db } from "./db.js";

const MAX_ACTIVE_KEYS = 10;
const hashKey = key => crypto.createHash("sha256").update(key).digest("hex"); // keys are 256-bit random, so a fast hash is fine

export class KeyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** The full key is returned exactly once, here. Only its hash is stored. */
export function createKey(userId, name) {
  name = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled key";
  const active = db.prepare("SELECT COUNT(*) n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL").get(userId).n;
  if (active >= MAX_ACTIVE_KEYS) throw new KeyError(`You can have at most ${MAX_ACTIVE_KEYS} active keys. Revoke one first.`, 409);

  const key = "lum_" + crypto.randomBytes(32).toString("base64url");
  const row = { id: crypto.randomUUID(), name, prefix: key.slice(0, 10), createdAt: Date.now() };
  db.prepare("INSERT INTO api_keys (id,user_id,name,prefix,hash,created_at) VALUES (?,?,?,?,?,?)")
    .run(row.id, userId, name, row.prefix, hashKey(key), row.createdAt);
  return { ...row, key };
}

export const listKeys = userId =>
  db.prepare(`SELECT id,name,prefix,created_at AS createdAt,last_used_at AS lastUsedAt FROM api_keys
              WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`).all(userId).map(r => ({ ...r }));

export const revokeKey = (userId, id) =>
  db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").run(Date.now(), id, userId).changes > 0;

/** Returns { id, userId } for a valid, non-revoked key, else null. */
export function verifyKey(key) {
  if (typeof key !== "string" || !key.startsWith("lum_") || key.length > 100) return null;
  const r = db.prepare("SELECT id,user_id FROM api_keys WHERE hash = ? AND revoked_at IS NULL").get(hashKey(key));
  if (!r) return null;
  db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(Date.now(), r.id);
  return { id: r.id, userId: r.user_id };
}
