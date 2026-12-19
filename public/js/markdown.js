// Small, safe Markdown renderer (everything is HTML-escaped first; links are http(s) only).
export const esc = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const icon = (name, cls = "size-4") => `<svg class="${cls}"><use href="/icons.svg#i-${name}"/></svg>`;

function inline(s) {
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return s;
}

function table(lines) {
  const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => inline(c.trim()));
  const [head, , ...rows] = lines;
  return `<div class="overflow-x-auto"><table><thead><tr>${cells(head).map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${
    rows.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

export function md(src) {
  let html = "";
  src.split(/```/).forEach((part, i) => {
    if (i % 2) {
      const nl = part.indexOf("\n"), lang = nl >= 0 ? part.slice(0, nl).trim() : "", code = nl >= 0 ? part.slice(nl + 1) : part;
      html += `<div class="not-prose my-4 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">`
        + `<div class="flex items-center justify-between border-b border-zinc-200 px-3 py-1.5 text-xs text-zinc-500 dark:border-zinc-800">`
        + `<span class="font-mono">${esc(lang || "code")}</span>`
        + `<button type="button" data-copy class="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100">${icon("copy", "size-3.5")}<span>Copy</span></button></div>`
        + `<pre class="scroll-thin overflow-x-auto p-3 font-mono text-[13px] leading-relaxed"><code>${esc(code.replace(/\n$/, ""))}</code></pre></div>`;
      return;
    }
    const lines = part.split("\n");
    let list = null, para = [];
    const flushP = () => { if (para.length) { html += `<p>${inline(para.join("\n")).replace(/\n/g, "<br>")}</p>`; para = []; } };
    const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
    for (let k = 0; k < lines.length; k++) {
      const ln = lines[k];
      let m;
      if (/^\s*\|.*\|\s*$/.test(ln) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[k + 1] || "")) {
        flushP(); flushL();
        const t = [ln, lines[k + 1]]; k += 2;
        while (k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k])) t.push(lines[k++]);
        k--; html += table(t); continue;
      }
      if ((m = ln.match(/^(#{1,4})\s+(.*)/))) { flushP(); flushL(); const n = Math.min(m[1].length + 1, 4); html += `<h${n}>${inline(m[2])}</h${n}>`; }
      else if ((m = ln.match(/^\s*[-*]\s+(.*)/))) { flushP(); if (list !== "ul") { flushL(); html += "<ul>"; list = "ul"; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = ln.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (list !== "ol") { flushL(); html += "<ol>"; list = "ol"; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = ln.match(/^>\s?(.*)/))) { flushP(); flushL(); html += `<blockquote>${inline(m[1])}</blockquote>`; }
      else if (/^\s*(---|\*\*\*)\s*$/.test(ln)) { flushP(); flushL(); html += "<hr>"; }
      else if (!ln.trim()) { flushP(); flushL(); }
      else { flushL(); para.push(ln); }
    }
    flushP(); flushL();
  });
  return html;
}

/** Splits a reply into its visible body and the "what to ask next" suggestions (<followups> block). */
export function splitFollowups(text, streaming = false) {
  const TAG = "<followups>";
  const i = text.indexOf(TAG);
  if (i < 0) {
    if (streaming) for (let k = Math.min(TAG.length - 1, text.length); k > 0; k--)   // hide a half-streamed tag
      if (text.endsWith(TAG.slice(0, k))) return { body: text.slice(0, -k).trimEnd(), chips: [] };
    return { body: text, chips: [] };
  }
  const rest = text.slice(i + TAG.length), end = rest.indexOf("</followups>");
  const chips = end < 0 ? [] : rest.slice(0, end).split("\n").map(l => l.replace(/^[-*\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 3);
  return { body: text.slice(0, i).trimEnd(), chips };
}
