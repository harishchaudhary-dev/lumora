import { db } from "./db.js";
import { MODES } from "./modes.js";
import { PLUGINS } from "./plugins.js";

const MAX = 1500;
const clean = v => String(v ?? "").replace(/\r/g, "").trim().slice(0, MAX);

/** Every preference, its default, and how to validate it. Unknown or invalid values fall back to the previous value. */
export const PREF_DEFAULTS = {
  theme: "system", fontSize: "", defaultMode: "general", enterSend: true, voiceLang: "",
  followups: true, length: "balanced", tone: "default", plugins: []
};
const ENUM = { theme: ["light", "dark", "system"], fontSize: ["14px", "", "18px"], length: ["concise", "balanced", "detailed"], tone: ["default", "friendly", "professional", "direct"] };
const VALID = {
  defaultMode: v => v in MODES,
  voiceLang: v => v === "" || /^[a-z]{2,3}-[A-Z]{2}$/.test(v),
  enterSend: v => typeof v === "boolean",
  followups: v => typeof v === "boolean"
};

export function cleanPrefs(input, base = PREF_DEFAULTS) {
  const out = { ...PREF_DEFAULTS, ...base }, i = input || {};
  for (const k of Object.keys(PREF_DEFAULTS)) {
    if (!(k in i)) continue;
    if (k === "plugins") { if (Array.isArray(i.plugins)) out.plugins = [...new Set(i.plugins.filter(id => typeof id === "string" && id in PLUGINS))]; }
    else if (ENUM[k]) { if (ENUM[k].includes(i[k])) out[k] = i[k]; }
    else if (VALID[k]?.(i[k])) out[k] = i[k];
  }
  return out;
}

export function getSettings(userId) {
  let s = {};
  try { s = JSON.parse(db.prepare("SELECT settings FROM users WHERE id = ?").get(userId)?.settings || "{}"); } catch {}
  return { about: clean(s.about), style: clean(s.style), prefs: cleanPrefs(s.prefs) };
}

/** Partial update: only the fields present in `input` change. */
export function saveSettings(userId, input = {}) {
  const cur = getSettings(userId);
  const next = {
    about: "about" in input ? clean(input.about) : cur.about,
    style: "style" in input ? clean(input.style) : cur.style,
    prefs: input.reset === true ? { ...PREF_DEFAULTS } : cleanPrefs(input.prefs, cur.prefs)
  };
  db.prepare("UPDATE users SET settings = ? WHERE id = ?").run(JSON.stringify(next), userId);
  return next;
}

const LENGTH = { concise: "Keep answers short and to the point: lead with the answer and skip optional sections.", detailed: "Give thorough, detailed answers with reasoning, examples and edge cases." };
const TONE = { friendly: "Use a warm, friendly, encouraging tone.", professional: "Use a polished, professional tone.", direct: "Be blunt and direct, with no pleasantries." };

/** Saved personalization as a system-prompt section (empty when nothing is set). */
export function instructionsPrompt(userId, settings = getSettings(userId)) {
  const { about, style, prefs } = settings;
  const lines = [
    about && `About the user: ${about}`,
    style && `How they want answers: ${style}`,
    LENGTH[prefs.length], TONE[prefs.tone]
  ].filter(Boolean);
  if (!lines.length) return "";
  return "\n\nThe user saved these personal preferences. Follow them unless they conflict with the rules above or with an explicit request in the current message:\n- " + lines.join("\n- ");
}
