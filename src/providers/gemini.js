import { config } from "../config.js";

const RETRIABLE = new Set([404, 429, 500, 503]);

/* ---- model health: skip a model for a while after it fails, so we stay on the best one that works ---- */
const cooldown = new Map();                                   // model -> timestamp until which it is skipped
const cooling = m => (cooldown.get(m) || 0) > Date.now();
function penalize(model, e) {
  let ms = 2 * 60_000;                                        // overloaded / stalled: retry in 2 minutes
  if (e.status === 404) ms = 24 * 3600_000;                   // model not available to this key
  if (e.status === 429) {                                     // quota: honour Google's retryDelay (capped)
    const d = /"retryDelay":\s*"(\d+)s"/.exec(e.message || "");
    ms = Math.min(((d ? Number(d[1]) : 3600) + 5) * 1000, 6 * 3600_000);
  }
  cooldown.set(model, Date.now() + ms);
}

/* ---- one streaming request; resolves after the first chunk so failures can fall through ---- */
async function open(model, key, body, firstByteMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), firstByteMs);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
      { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body, signal: ctrl.signal }
    );
    if (!r.ok) throw Object.assign(new Error(await r.text()), { status: r.status });
    const it = r.body[Symbol.asyncIterator]();
    return { first: await it.next(), it };
  } finally { clearTimeout(timer); }
}

const MAX_TOOL_ROUNDS = 4;

/**
 * Streams a reply from Google Gemini. `gen` = { temperature, thinking: "low"|"high" } tunes it per task.
 * `tools` (see plugins.js) lets the model call plugins: we run them and feed the results back (max 4 rounds).
 * Returns { refused, model }.
 */
export async function stream({ system, messages, onText, onTool, gen = {}, tools = [], signal }) {
  const { key, models } = config.gemini;
  const contents = messages.map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }, ...(m.files || []).map(f => ({ inlineData: { mimeType: f.mime, data: f.data } }))]
  }));
  const generationConfig = { temperature: gen.temperature ?? 0.4, maxOutputTokens: 16384 };
  const firstByteMs = gen.thinking === "high" ? 45_000 : 30_000;
  const byName = Object.fromEntries(tools.map(t => [t.declaration.name, t]));
  const decls = tools.length ? { tools: [{ functionDeclarations: tools.map(t => t.declaration) }] } : {};

  /** Opens a stream on the best healthy model (falling through the chain on overload/quota). */
  async function connect(useTools) {
    const base = { systemInstruction: { parts: [{ text: system }] }, contents, ...(useTools ? decls : {}) };
    const tuned = JSON.stringify({ ...base, generationConfig: gen.thinking ? { ...generationConfig, thinkingConfig: { thinkingLevel: gen.thinking } } : generationConfig });
    const plain = JSON.stringify({ ...base, generationConfig });
    const live = models.filter(m => !cooling(m));
    let lastErr;
    for (const model of live.length ? live : models) {
      try {
        try { return { conn: await open(model, key, tuned, firstByteMs), used: model }; }
        catch (e) { if (e.status === 400 && tuned !== plain) return { conn: await open(model, key, plain, firstByteMs), used: model }; throw e; }
      } catch (e) {
        lastErr = e;
        if (e.status && !RETRIABLE.has(e.status)) throw e;      // 401/403/400: another model won't help
        penalize(model, e);
        console.warn(`gemini ${model} unavailable (${e.status || e.name}); skipping it for a while`);
      }
    }
    throw lastErr;
  }

  let used;
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const c = await connect(tools.length > 0 && round < MAX_TOOL_ROUNDS);
    const { conn } = c; used = c.used;
    const dec = new TextDecoder(), modelParts = [], calls = [];
    let buf = "";
    const feed = chunk => {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
        for (const p of j.candidates?.[0]?.content?.parts || []) {
          if (p.functionCall) { calls.push(p); modelParts.push(p); }
          else if (p.text && !p.thought) { modelParts.push(p); onText(p.text); }
        }
      }
    };
    if (!conn.first.done) feed(conn.first.value);
    for (let n = await conn.it.next(); !n.done && !signal?.aborted; n = await conn.it.next()) feed(n.value);
    if (signal?.aborted) { conn.it.return?.(); break; }
    if (!calls.length) break;

    // run the requested plugins, then let the model continue with their results
    contents.push({ role: "model", parts: modelParts });
    const results = [];
    for (const p of calls) {
      const t = byName[p.functionCall.name], args = p.functionCall.args || {};
      if (!t) { results.push({ functionResponse: { name: p.functionCall.name, response: { error: "Unknown tool." } } }); continue; }
      onTool?.({ label: t.label, note: t.note(args) });
      results.push({ functionResponse: { name: t.declaration.name, response: await t.run(args) } });
    }
    contents.push({ role: "user", parts: results });
  }
  return { refused: false, model: used };
}
