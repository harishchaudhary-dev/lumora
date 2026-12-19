import { Router } from "express";
import { MODES, BASE_PROMPT, ANALYSIS_PROMPT, FOLLOWUPS_PROMPT } from "../modes.js";
import { parseAttachments, textBlock } from "../attachments.js";
import { provider } from "../providers/index.js";
import { requireAuth } from "../auth.js";
import { rateLimit } from "../ratelimit.js";
import { config } from "../config.js";
import * as chats from "../chats.js";
import { instructionsPrompt, getSettings } from "../settings.js";
import { toolsFor, pluginList } from "../plugins.js";

const MAX_CHARS = 8000;

const titleOf = (content, att) =>
  (content.replace(/\s+/g, " ").trim() || (att.files[0] || att.texts[0] ? `File: ${(att.files[0] || att.texts[0]).name}` : "New chat")).slice(0, 60);

const router = Router();
router.use(requireAuth);

router.get("/modes", (_req, res) =>
  res.json(Object.entries(MODES).map(([id, m]) => ({ id, label: m.label }))));

router.get("/plugins", (_req, res) => res.json(pluginList()));

router.post("/chat",
  rateLimit({ max: config.rateLimitPerMin, message: "Too many requests. Please wait a minute.", key: req => req.user.id }),
  async (req, res) => {
    const body = req.body || {};
    const mode = MODES[body.mode] ? body.mode : "general";
    const regen = body.regenerate === true;
    const content = regen ? "" : String(body.content ?? "").slice(0, MAX_CHARS);
    const att = regen ? { files: [], texts: [] } : parseAttachments(body);
    if (!att) return res.status(400).json({ error: "Unsupported or oversized attachment." });
    if (!regen && !content.trim() && !att.files.length && !att.texts.length) return res.status(400).json({ error: "Message is empty." });

    let chat;
    if (regen) {
      chat = chats.getChat(req.user.id, String(body.chatId ?? ""));
      if (!chat) return res.status(404).json({ error: "Chat not found." });
      if (chats.dropLastReply(chat.id) !== "user") return res.status(400).json({ error: "Nothing to regenerate." });
      chats.setMode(chat.id, mode);
    } else if (body.chatId) {
      chat = chats.getChat(req.user.id, String(body.chatId));
      if (!chat) return res.status(404).json({ error: "Chat not found." });
      chats.setMode(chat.id, mode);
    } else chat = chats.createChat(req.user.id, mode, titleOf(content, att));

    if (!regen) chats.addMessage(chat.id, "user", content, [
      ...att.files.map(f => ({ kind: "file", name: f.name, mime: f.mime, data: f.data })),
      ...att.texts.map(t => ({ kind: "text", name: t.name, mime: "text/plain", data: textBlock(t) }))
    ]);

    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache",
      "X-Chat-Id": chat.id, "X-Chat-Title": encodeURIComponent(chat.title)
    });
    // "Stop" in the UI closes the connection: stop generating and keep what was already written.
    const ctl = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ctl.abort(); });
    let reply = "", ok = false;
    try {
      const ctx = chats.context(chat.id);
      const hasAtt = att.files.length || att.texts.length || ctx.some(m => m.files?.length);
      const prefs = getSettings(req.user.id);
      const system = `${BASE_PROMPT}${instructionsPrompt(req.user.id, prefs)}\n\nCurrent mode: ${MODES[mode].prompt}${hasAtt ? `\n\n${ANALYSIS_PROMPT}` : ""}${prefs.prefs.followups ? `\n\n${FOLLOWUPS_PROMPT}` : ""}`;
      const { refused } = await provider.stream({
        system, messages: ctx, gen: MODES[mode].gen, signal: ctl.signal, tools: toolsFor(body.plugins),
        onTool: ({ label, note }) => { const n = `> Plugin · **${label}**${note ? ` · \`${note.replace(/[`\n]/g, " ")}\`` : ""}\n\n`; reply += n; res.write(n); },
        onText: t => { reply += t; res.write(t); }
      });
      if (refused) { const n = "\n\n_I can't help with that request._"; reply += n; res.write(n); }
      ok = true;
    } catch (e) {
      console.error("chat error:", e?.status, e?.message);
      res.write("\n\n[Service error. Please try again.]");
    }
    if (ctl.signal.aborted) reply = reply.replace(/<followups>[\s\S]*$/, "").replace(/<f[a-z]*$/, "").trimEnd();
    if ((ok || ctl.signal.aborted) && reply.trim()) chats.addMessage(chat.id, "assistant", reply);
    res.end();
  });

export default router;
