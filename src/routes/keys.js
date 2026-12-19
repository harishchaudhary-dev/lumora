import { Router } from "express";
import { requireAuth } from "../auth.js";
import { createKey, listKeys, revokeKey, KeyError } from "../apikeys.js";

// Key management for the signed-in user (session cookie). The keys themselves authenticate /v1/*.
const router = Router();
router.use(requireAuth);

router.get("/", (req, res) => res.json({ keys: listKeys(req.user.id) }));

router.post("/", (req, res) => {
  try { res.status(201).json({ key: createKey(req.user.id, req.body?.name) }); }
  catch (e) {
    if (e instanceof KeyError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

router.delete("/:id", (req, res) =>
  revokeKey(req.user.id, req.params.id) ? res.json({ ok: true }) : res.status(404).json({ error: "Key not found." }));

export default router;
