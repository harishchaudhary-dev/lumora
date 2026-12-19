import crypto from "node:crypto";
import { config } from "./config.js";
import { db, tx } from "./db.js";

const COOKIE = "lumora_session";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const scrypt = (pw, salt) =>
  new Promise((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k))));
const DUMMY_SALT = crypto.randomBytes(16); // keeps login timing equal for unknown emails
const pub = u => ({ id: u.id, name: u.name, email: u.email });
const byEmail = email => db.prepare("SELECT * FROM users WHERE email = ?").get(email);
const byId = id => db.prepare("SELECT * FROM users WHERE id = ?").get(id);

export class AuthError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export async function register({ name, email, password }) {
  name = String(name ?? "").trim();
  email = String(email ?? "").trim().toLowerCase();
  password = String(password ?? "");
  if (!name || name.length > 60) throw new AuthError("Please enter your name (max 60 characters).");
  if (!EMAIL_RE.test(email) || email.length > 120) throw new AuthError("Please enter a valid email address.");
  if (password.length < 8 || password.length > 128) throw new AuthError("Password must be 8–128 characters.");
  if (byEmail(email)) throw new AuthError("An account with this email already exists.", 409);

  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt);
  const user = { id: crypto.randomUUID(), name, email };
  try {
    db.prepare("INSERT INTO users (id,name,email,salt,hash,created_at) VALUES (?,?,?,?,?,?)")
      .run(user.id, name, email, salt.toString("hex"), hash.toString("hex"), Date.now());
  } catch { throw new AuthError("An account with this email already exists.", 409); } // UNIQUE race
  return user;
}

export async function login(email, password) {
  email = String(email ?? "").trim().toLowerCase();
  password = String(password ?? "").slice(0, 128);
  const u = byEmail(email);
  const hasPw = !!(u && u.salt && u.hash);
  const hash = await scrypt(password, hasPw ? Buffer.from(u.salt, "hex") : DUMMY_SALT);
  if (!hasPw || !crypto.timingSafeEqual(hash, Buffer.from(u.hash, "hex")))
    throw new AuthError("Incorrect email or password, or this account uses Google/GitHub sign-in.", 401);
  return pub(u);
}

/* ---------- social sign-in (Google / GitHub) ---------- */
// Only called with an email the provider has verified.
export function oauthUser({ provider, subject, email, name }) {
  email = String(email).trim().toLowerCase();
  const link = db.prepare("SELECT user_id FROM identities WHERE provider = ? AND sub = ?").get(provider, subject);
  let u = link ? byId(link.user_id) : byEmail(email);
  if (u) {
    db.prepare("INSERT OR IGNORE INTO identities (provider,sub,user_id) VALUES (?,?,?)").run(provider, subject, u.id);
    // The provider just proved ownership of this email, so any earlier (unverified) password is dropped.
    db.prepare("UPDATE users SET salt = NULL, hash = NULL WHERE id = ?").run(u.id);
    return pub(u);
  }
  u = { id: crypto.randomUUID(), name: String(name || email.split("@")[0]).slice(0, 60), email };
  tx(() => {
    db.prepare("INSERT INTO users (id,name,email,created_at) VALUES (?,?,?,?)").run(u.id, u.name, u.email, Date.now());
    db.prepare("INSERT INTO identities (provider,sub,user_id) VALUES (?,?,?)").run(provider, subject, u.id);
  });
  return pub(u);
}

/* ---------- signed session cookie (stateless, HMAC-SHA256) ---------- */
const b64 = s => Buffer.from(s).toString("base64url");
const sign = data => crypto.createHmac("sha256", config.sessionSecret).update(data).digest("base64url");

export function startSession(res, user) {
  const exp = Date.now() + config.sessionDays * 864e5;
  const payload = b64(JSON.stringify({ id: user.id, exp, sv: byId(user.id)?.sv ?? 0 }));
  const flags = ["HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${config.sessionDays * 86400}`];
  if (config.secureCookie) flags.push("Secure");
  res.append("Set-Cookie", `${COOKIE}=${payload}.${sign(payload)}; ${flags.join("; ")}`);
}

export function endSession(res) {
  res.append("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

export function currentUser(req) {
  const raw = (req.headers.cookie || "").split(";").map(s => s.trim()).find(s => s.startsWith(COOKIE + "="));
  if (!raw) return null;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!payload || !sig) return null;
  const good = Buffer.from(sign(payload)), got = Buffer.from(sig);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try {
    const { id, exp, sv = 0 } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!(exp > Date.now())) return null;
    const u = byId(id);
    return u && u.sv === sv ? pub(u) : null;               // a bumped version revokes every older session
  } catch { return null; }
}

export function requireAuth(req, res, next) {
  req.user = currentUser(req);
  if (req.user) return next();
  if (req.originalUrl.startsWith("/api/")) return res.status(401).json({ error: "Please sign in." });
  res.redirect("/login");
}

/* ---------- account management (profile page) ---------- */
export function accountInfo(userId) {
  const u = byId(userId);
  const providers = db.prepare("SELECT DISTINCT provider FROM identities WHERE user_id = ?").all(userId).map(r => r.provider);
  const n = sql => db.prepare(sql).get(userId).n;
  return {
    id: u.id, name: u.name, email: u.email, createdAt: u.created_at,
    hasPassword: !!(u.salt && u.hash), providers,
    stats: {
      chats: n("SELECT COUNT(*) n FROM chats WHERE user_id = ?"),
      messages: n("SELECT COUNT(*) n FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = ?)")
    }
  };
}

export function updateName(userId, name) {
  name = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new AuthError("Please enter a name (max 60 characters).");
  db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, userId);
  return name;
}

/** Changes (or, for social-login accounts, sets) the password. `current` is required when one exists. */
export async function changePassword(userId, current, next) {
  const u = byId(userId);
  next = String(next ?? "");
  if (next.length < 8 || next.length > 128) throw new AuthError("New password must be 8–128 characters.");
  if (u.salt && u.hash) {
    const h = await scrypt(String(current ?? "").slice(0, 128), Buffer.from(u.salt, "hex"));
    if (!crypto.timingSafeEqual(h, Buffer.from(u.hash, "hex"))) throw new AuthError("Your current password is incorrect.", 401);
  }
  const salt = crypto.randomBytes(16), hash = await scrypt(next, salt);
  db.prepare("UPDATE users SET salt = ?, hash = ?, sv = sv + 1 WHERE id = ?").run(salt.toString("hex"), hash.toString("hex"), userId);   // also signs out other devices
}

export const revokeOtherSessions = userId => db.prepare("UPDATE users SET sv = sv + 1 WHERE id = ?").run(userId);

export const deleteUser = userId => db.prepare("DELETE FROM users WHERE id = ?").run(userId).changes > 0;
