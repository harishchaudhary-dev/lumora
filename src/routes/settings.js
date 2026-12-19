import { Router } from "express";
import { requireAuth } from "../auth.js";
import { getSettings, saveSettings } from "../settings.js";

const router = Router();
router.use(requireAuth);
router.get("/", (req, res) => res.json(getSettings(req.user.id)));
router.put("/", (req, res) => res.json(saveSettings(req.user.id, req.body)));
export default router;
