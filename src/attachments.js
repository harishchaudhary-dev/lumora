import { profileCSV } from "./analyze.js";

const MAX_FILES = 4, MAX_B64 = 5_600_000, MAX_TEXT = 60_000, MAX_TEXT_IN = 4_200_000;
const FILE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"]);
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function parseAttachments(body) {
  const files = (Array.isArray(body?.files) ? body.files : []).slice(0, MAX_FILES).map(f => {
    if (!FILE_TYPES.has(f?.mime) || typeof f.data !== "string" || f.data.length > MAX_B64 || !B64.test(f.data)) return null;
    return { name: String(f.name ?? "file").slice(0, 100), mime: f.mime, data: f.data };
  });
  if (files.includes(null)) return null;
  const texts = (Array.isArray(body?.texts) ? body.texts : []).slice(0, MAX_FILES).map(t =>
    ({ name: String(t?.name ?? "file").slice(0, 100), text: String(t?.text ?? "").slice(0, MAX_TEXT_IN) }));
  return { files, texts };
}

// Text files become one prepared block (with an exact computed profile for CSV/TSV) that is stored once
// and reused on follow-up questions.
export function textBlock({ name, text }) {
  const profile = /\.(csv|tsv)$/i.test(name) ? profileCSV(name, text) : null;
  const cut = text.length > MAX_TEXT;
  let b = `\n\n[Attached file: ${name}]`;
  if (profile) b += `\nComputed profile (exact, calculated by code over ALL rows):\n${profile}`;
  b += `\n${cut ? `(Showing the first ${MAX_TEXT.toLocaleString()} of ${text.length.toLocaleString()} characters.)` : ""}\n\`\`\`\n${text.slice(0, MAX_TEXT)}\n\`\`\``;
  return b;
}

