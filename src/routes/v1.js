import { Router } from "express";
import { MODES, BASE_PROMPT, ANALYSIS_PROMPT } from "../modes.js";
import { parseAttachments, textBlock } from "../attachments.js";
import { provider, providerName } from "../providers/index.js";
import { verifyKey } from "../apikeys.js";
import { rateLimit } from "../ratelimit.js";
import { config } from "../config.js";
import { toolsFor, pluginList } from "../plugins.js";

// Public Lumora API, authenticated with `Authorization: Bearer lum_...`. Stateless: the caller sends the
// conversation, nothing is stored.
const MAX_TURNS = 30, MAX_CHARS = 8000;
const err = (res, status, type, message) => res.status(status).json({ error: { type, message } });

const router = Router();

// Bearer tokens (not cookies), so allowing any origin is safe.
router.use((req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400"
  });
  req.method === "OPTIONS" ? res.sendStatus(204) : next();
});

router.use((req, res, next) => {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "");
  const key = m && verifyKey(m[1]);
  if (!key) return err(res, 401, "authentication_error", "Missing or invalid API key. Send 'Authorization: Bearer lum_...'.");
  req.apiKey = key;
  next();
});
router.use(rateLimit({
  max: config.rateLimitPerMin, key: req => req.apiKey.id,
  message: "Rate limit exceeded. Please wait a minute."
}));

router.get("/plugins", (_req, res) => res.json(pluginList()));
router.get("/modes", (_req, res) =>
  res.json({ modes: Object.entries(MODES).map(([id, m]) => ({ id, label: m.label })) }));

/**
 * POST /v1/chat
 * { message: "text" }  or  { messages: [{role, content}, ...] }   (last must be from the user)
 * optional: mode, stream (true = plain-text stream), files: [{name,mime,data(base64)}], texts: [{name,text}]
 */
router.post("/chat", async (req, res) => {
  const body = req.body || {};
  const mode = MODES[body.mode] ? body.mode : "general";

  let messages;
  if (Array.isArray(body.messages)) {
    if (!body.messages.length || body.messages.length > MAX_TURNS) return err(res, 400, "invalid_request", `'messages' must have 1-${MAX_TURNS} items.`);
    messages = body.messages.map(m => ({ role: m?.role === "assistant" ? "assistant" : "user", content: String(m?.content ?? "").slice(0, MAX_CHARS) }));
  } else if (typeof body.message === "string") {
    messages = [{ role: "user", content: body.message.slice(0, MAX_CHARS) }];
  } else return err(res, 400, "invalid_request", "Provide 'message' (string) or 'messages' (array).");

  if (messages[0].role !== "user" || messages.at(-1).role !== "user")
    return err(res, 400, "invalid_request", "The conversation must start and end with a user message.");

  const att = parseAttachments(body);
  if (!att) return err(res, 400, "invalid_request", "Unsupported or oversized attachment (images/PDF up to ~4 MB, max 4 files).");
  const last = messages.at(-1);
  for (const t of att.texts) last.content += textBlock(t);
  if (att.files.length) last.files = att.files;
  if (!last.content.trim()) last.content = "Please look at the attached file(s).";

  const hasAtt = att.files.length || att.texts.length;
  const system = `${BASE_PROMPT}\n\nCurrent mode: ${MODES[mode].prompt}${hasAtt ? `\n\n${ANALYSIS_PROMPT}` : ""}`;

  if (body.stream === true) {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });
    try {
      const { refused } = await provider.stream({ system, messages, onText: t => res.write(t), gen: MODES[mode].gen, tools: toolsFor(body.plugins) });
      if (refused) res.write("\n\n[refused]");
    } catch (e) { console.error("v1 stream error:", e?.status, e?.message); res.write("\n\n[upstream_error]"); }
    return res.end();
  }

  let reply = "";
  try {
    const out = await provider.stream({ system, messages, onText: t => (reply += t), gen: MODES[mode].gen, tools: toolsFor(body.plugins) });
    res.json({ mode, model: out.model || providerName, reply, refused: !!out.refused });
  } catch (e) {
    console.error("v1 chat error:", e?.status, e?.message);
    err(res, 502, "upstream_error", "The AI provider failed. Please try again.");
  }
});

router.use((_req, res) => err(res, 404, "not_found", "Unknown endpoint. See GET /v1/modes and POST /v1/chat."));

export default router;
