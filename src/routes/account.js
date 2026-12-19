import { Router } from "express";
import { requireAuth, accountInfo, updateName, changePassword, deleteUser, endSession, startSession, revokeOtherSessions, AuthError } from "../auth.js";
import { rateLimit } from "../ratelimit.js";
import { providerName } from "../providers/index.js";
import { getSettings } from "../settings.js";
import * as chats from "../chats.js";

const router = Router();
router.use(requireAuth);
const limiter = rateLimit({ max: 8, message: "Too many attempts. Please wait a minute.", key: req => req.user.id });

const wrap = fn => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (e) {
    if (e instanceof AuthError) return res.status(e.status).json({ error: e.message });
    console.error("account error:", e); res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};

router.get("/", wrap(req => ({ ...accountInfo(req.user.id), engine: providerName })));
router.patch("/", wrap(req => ({ name: updateName(req.user.id, req.body?.name) })));
router.post("/password", limiter, wrap(async req => { await changePassword(req.user.id, req.body?.current, req.body?.next); startSession(req.res, req.user); return { ok: true }; }));
router.post("/sign-out-everywhere", wrap(req => { revokeOtherSessions(req.user.id); startSession(req.res, req.user); return { ok: true }; }));

router.get("/export", (req, res) => {
  res.set({ "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="lumora-export.json"' });
  res.send(JSON.stringify({ exportedAt: new Date().toISOString(), account: accountInfo(req.user.id), instructions: getSettings(req.user.id), chats: chats.exportAll(req.user.id) }, null, 2));
});

router.delete("/chats", wrap(req => ({ deleted: chats.deleteAllChats(req.user.id) })));

router.delete("/", limiter, (req, res) => {
  if (String(req.body?.confirm ?? "").trim().toLowerCase() !== req.user.email) return res.status(400).json({ error: "Type your email address to confirm." });
  deleteUser(req.user.id); endSession(res); res.json({ ok: true });
});

export default router;
