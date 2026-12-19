import crypto from "node:crypto";
import { Router } from "express";
import { config } from "./config.js";
import { oauthUser, startSession } from "./auth.js";

const STATE_COOKIE = "lumora_oauth";
const json = async r => { if (!r.ok) throw new Error(`${r.url} -> ${r.status}`); return r.json(); };

const PROVIDERS = {
  google: {
    label: "Google",
    creds: () => config.google,
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    params: { scope: "openid email profile", prompt: "select_account" },
    async profile(code, redirectUri) {
      const { id, secret } = config.google;
      const tok = await json(await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirectUri, grant_type: "authorization_code" })
      }));
      const p = await json(await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tok.access_token}` }
      }));
      if (!p.email || p.email_verified !== true) throw new Error("Google email not verified");
      return { subject: String(p.sub), email: p.email, name: p.name };
    }
  },
  github: {
    label: "GitHub",
    creds: () => config.github,
    authUrl: "https://github.com/login/oauth/authorize",
    params: { scope: "read:user user:email" },
    async profile(code, redirectUri) {
      const { id, secret } = config.github;
      const tok = await json(await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ code, client_id: id, client_secret: secret, redirect_uri: redirectUri })
      }));
      if (!tok.access_token) throw new Error("GitHub token exchange failed");
      const h = { Authorization: `Bearer ${tok.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "lumora" };
      const [user, emails] = await Promise.all([
        json(await fetch("https://api.github.com/user", { headers: h })),
        json(await fetch("https://api.github.com/user/emails", { headers: h }))
      ]);
      const e = emails.find(x => x.primary && x.verified) || emails.find(x => x.verified);
      if (!e) throw new Error("GitHub account has no verified email");
      return { subject: String(user.id), email: e.email, name: user.name || user.login };
    }
  }
};

const ready = p => !!(p.creds().id && p.creds().secret);
const cb = name => `${config.appUrl}/api/auth/${name}/callback`;
const fail = (res, code) => { res.clearCookie?.(STATE_COOKIE); res.redirect(`/login?error=${code}`); };

const router = Router();

router.get("/providers", (_req, res) =>
  res.json(Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) => [k, ready(p)]))));

router.get("/:name/start", (req, res) => {
  const p = PROVIDERS[req.params.name];
  if (!p) return res.redirect("/login?error=oauth_failed");
  if (!ready(p)) return res.redirect(`/login?error=${req.params.name}_not_configured`);
  const state = crypto.randomBytes(16).toString("hex");
  res.append("Set-Cookie", `${STATE_COOKIE}=${state}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600${config.secureCookie ? "; Secure" : ""}`);
  const q = new URLSearchParams({
    client_id: p.creds().id, redirect_uri: cb(req.params.name), response_type: "code", state, ...p.params
  });
  res.redirect(`${p.authUrl}?${q}`);
});

router.get("/:name/callback", async (req, res) => {
  const p = PROVIDERS[req.params.name];
  if (!p || !ready(p)) return res.redirect("/login?error=oauth_failed");
  const cookie = (req.headers.cookie || "").split(";").map(s => s.trim()).find(s => s.startsWith(STATE_COOKIE + "="));
  const expected = cookie?.slice(STATE_COOKIE.length + 1) || "";
  const got = String(req.query.state || "");
  res.append("Set-Cookie", `${STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0`);
  if (req.query.error) return res.redirect("/login?error=oauth_denied");
  if (!expected || expected.length !== got.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got)))
    return res.redirect("/login?error=oauth_failed");
  try {
    const profile = await p.profile(String(req.query.code || ""), cb(req.params.name));
    startSession(res, oauthUser({ provider: req.params.name, ...profile }));
    res.redirect("/");
  } catch (e) {
    console.error(`${req.params.name} sign-in failed:`, e.message);
    res.redirect("/login?error=oauth_failed");
  }
});

export default router;
