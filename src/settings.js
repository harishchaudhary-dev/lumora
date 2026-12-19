import { db } from "./db.js";

const MAX = 1500;
const clean = v => String(v ?? "").replace(/\r/g, "").trim().slice(0, MAX);

export function getSettings(userId) {
  try {
    const s = JSON.parse(db.prepare("SELECT settings FROM users WHERE id = ?").get(userId)?.settings || "{}");
    return { about: clean(s.about), style: clean(s.style) };
  } catch { return { about: "", style: "" }; }
}

export function saveSettings(userId, input) {
  const s = { about: clean(input?.about), style: clean(input?.style) };
  db.prepare("UPDATE users SET settings = ? WHERE id = ?").run(JSON.stringify(s), userId);
  return s;
}

/** Custom instructions, as a system-prompt section (empty when the user set none). */
export function instructionsPrompt(userId) {
  const { about, style } = getSettings(userId);
  if (!about && !style) return "";
  return "\n\nThe user saved these personal preferences. Follow them unless they conflict with the rules above or with an explicit request in the current message:"
    + (about ? `\n- About the user: ${about}` : "")
    + (style ? `\n- How they want answers: ${style}` : "");
}
