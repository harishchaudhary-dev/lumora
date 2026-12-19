// Exact, code-computed profiling of CSV/TSV data, so the model reasons over real numbers
// instead of doing arithmetic on raw text.

const MAX_ROWS = 200_000, MAX_COLS = 40;

function detectDelimiter(line) {
  let best = ",", n = 0;
  for (const d of [",", ";", "\t", "|"]) {
    const c = line.split(d).length - 1;
    if (c > n) { n = c; best = d; }
  }
  return best;
}

function parseCSV(text, delim) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const num = s => {
  const t = s.trim().replace(/^[$€£₹]/, "").replace(/%$/, "").replace(/,(?=\d{3}\b)/g, "");
  return t !== "" && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? Number(t) : NaN;
};
const fmt = n => (Number.isInteger(n) ? String(n) : Number(n.toPrecision(10)).toString());

export function profileCSV(name, text) {
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? undefined : text.search(/\r?\n/));
  const delim = detectDelimiter(firstLine);
  const rows = parseCSV(text, delim);
  if (rows.length < 3 || rows[0].length < 2) return null;

  const header = rows[0].map((h, i) => (h.trim() || `col${i + 1}`).slice(0, 60));
  const data = rows.slice(1).filter(r => r.some(c => c.trim() !== ""));
  const out = [`Dataset "${name}": ${data.length} rows × ${header.length} columns${rows.length > MAX_ROWS ? " (profile covers the first 200,000 rows)" : ""}.`];

  const catCols = [], numCols = [];
  header.slice(0, MAX_COLS).forEach((h, ci) => {
    const vals = data.map(r => (r[ci] ?? "").trim());
    const filled = vals.filter(v => v !== "");
    const missing = vals.length - filled.length;
    const nums = filled.map(num);
    const isNum = filled.length > 0 && nums.filter(n => !Number.isNaN(n)).length / filled.length >= 0.8;
    let line = `- ${h}: `;
    if (isNum) {
      const v = nums.filter(n => !Number.isNaN(n)).sort((a, b) => a - b);
      const sum = v.reduce((a, b) => a + b, 0), mean = sum / v.length;
      const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      numCols.push(ci);
      line += `numeric; count ${v.length}, min ${fmt(v[0])}, max ${fmt(v.at(-1))}, mean ${fmt(mean)}, median ${fmt(med)}, std ${fmt(sd)}, sum ${fmt(sum)}`;
    } else {
      const freq = new Map();
      for (const x of filled) freq.set(x, (freq.get(x) || 0) + 1);
      const top = [...freq].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, c]) => `"${k.slice(0, 40)}" ×${c}`);
      if (freq.size >= 2 && freq.size <= 12 && filled.length >= vals.length * 0.9) catCols.push(ci);
      line += `text; ${freq.size} unique; top: ${top.join(", ") || "n/a"}`;
    }
    out.push(line + (missing ? `; ${missing} missing` : ""));
  });
  if (header.length > MAX_COLS) out.push(`(${header.length - MAX_COLS} more columns not profiled)`);

  // Exact group-by totals (e.g. revenue by region), the questions models most often get wrong from raw rows.
  for (const ci of catCols.slice(0, 3)) {
    for (const ni of numCols.slice(0, 3)) {
      const g = new Map();
      for (const r of data) {
        const k = (r[ci] ?? "").trim(), v = num(r[ni] ?? "");
        if (k === "" || Number.isNaN(v)) continue;
        const e = g.get(k) || { n: 0, sum: 0 };
        e.n++; e.sum += v; g.set(k, e);
      }
      const parts = [...g].sort((a, b) => b[1].sum - a[1].sum)
        .map(([k, e]) => `${k.slice(0, 30)}: sum ${fmt(e.sum)}, mean ${fmt(e.sum / e.n)}, n ${e.n}`);
      out.push(`Totals of ${header[ni]} by ${header[ci]} (highest first): ${parts.join(" | ")}`);
    }
  }

  const dupes = data.length - new Set(data.map(r => r.join("\u0001"))).size;
  if (dupes) out.push(`Duplicate rows: ${dupes}.`);
  return out.join("\n");
}
