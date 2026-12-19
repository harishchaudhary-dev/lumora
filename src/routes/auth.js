import { Router } from "express";
import { register, login, startSession, endSession, currentUser, AuthError } from "../auth.js";
import { rateLimit } from "../ratelimit.js";
import oauth from "../oauth.js";

const router = Router();
const limiter = rateLimit({ max: 10, message: "Too many attempts. Please wait a minute." });

const handle = fn => async (req, res) => {
  try {
    const user = await fn(req.body || {});
    startSession(res, user);
    res.json({ user });
  } catch (e) {
    if (e instanceof AuthError) return res.status(e.status).json({ error: e.message });
    console.error("auth error:", e);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};

router.post("/signup", limiter, handle(b => register(b)));
router.post("/login", limiter, handle(b => login(b.email, b.password)));
router.post("/logout", (_req, res) => { endSession(res); res.json({ ok: true }); });
router.get("/me", (req, res) => {
  const user = currentUser(req);
  user ? res.json({ user }) : res.status(401).json({ error: "Not signed in." });
});

router.use(oauth);

export default router;
