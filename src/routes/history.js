import { Router } from "express";
import { requireAuth } from "../auth.js";
import * as chats from "../chats.js";

const router = Router();
router.use(requireAuth);

router.get("/chats", (req, res) => res.json({ chats: chats.listChats(req.user.id, String(req.query.q ?? "")) }));

router.get("/chats/:id", (req, res) => {
  const chat = chats.getChat(req.user.id, req.params.id);
  if (!chat) return res.status(404).json({ error: "Chat not found." });
  res.json({ chat, messages: chats.transcript(chat.id) });
});

router.patch("/chats/:id", (req, res) => {
  if (typeof req.body?.pinned === "boolean")
    return chats.setPinned(req.user.id, req.params.id, req.body.pinned) ? res.json({ ok: true }) : res.status(404).json({ error: "Chat not found." });
  const title = String(req.body?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!title) return res.status(400).json({ error: "Title can't be empty." });
  chats.renameChat(req.user.id, req.params.id, title) ? res.json({ ok: true, title }) : res.status(404).json({ error: "Chat not found." });
});

router.delete("/chats/:id", (req, res) =>
  chats.deleteChat(req.user.id, req.params.id) ? res.json({ ok: true }) : res.status(404).json({ error: "Chat not found." }));

// Serves a stored attachment (image preview / PDF) to its owner only.
router.get("/attachments/:id", (req, res) => {
  const a = chats.getAttachment(req.user.id, Number(req.params.id));
  if (!a || a.kind !== "file") return res.status(404).end();
  const inline = a.mime.startsWith("image/");
  res.set({
    "Content-Type": a.mime,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
    "Cache-Control": "private, max-age=86400"
  });
  res.send(Buffer.from(a.data, "base64"));
});

export default router;
