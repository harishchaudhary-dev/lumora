import { esc } from "./markdown.js";

// Reusable expert prompts. Text in [brackets] is a placeholder to fill in.
const LIBRARY = [
  ["Coding", "coder", "Code review", "Review this code like a senior engineer. List bugs, security issues, performance problems and readability issues, ordered by severity, and show the fixed version:\n\n[paste code]"],
  ["Coding", "coder", "Debug an error", "Help me debug this. Explain the root cause, then give the fix and how to prevent it:\n\nError: [paste error]\nCode: [paste code]\nWhat I expected: [expected]"],
  ["Coding", "coder", "Design an API", "Design a REST API for [product]. Give resources, endpoints, request/response examples, auth, error format, pagination and versioning, and call out the key trade-offs."],
  ["Coding", "coder", "Write unit tests", "Write thorough unit tests for this code using [framework]. Cover edge cases and failure paths:\n\n[paste code]"],
  ["Coding", "coder", "Optimize a SQL query", "Optimize this SQL query. Explain what is slow, suggest indexes, and show the rewritten query:\n\n[paste query]\nSchema: [tables and columns]"],
  ["Coding", "coder", "Architecture decision", "I need to choose between [option A] and [option B] for [project]. Compare them in a table (cost, scale, complexity, team skills, risk) and recommend one."],
  ["Data", "data", "Explore a dataset", "Analyze the attached file. Profile every column, find data-quality problems, the 5 most important insights, and suggest 3 charts worth building."],
  ["Data", "analyst", "KPI summary", "From the attached data, build an executive summary: headline numbers, trends, anomalies, and 3 recommended actions with expected impact."],
  ["Data", "data", "Write an SQL report", "Write SQL for this report: [describe the report]. Tables: [schema]. Explain the joins and any assumptions."],
  ["Writing", "writer", "Professional email", "Write a clear, professional email to [recipient] about [topic]. Tone: [formal/friendly]. Include a clear ask and a deadline of [date]."],
  ["Writing", "writer", "Improve my writing", "Rewrite this to be clearer, tighter and more persuasive while keeping my voice. Show what you changed and why:\n\n[paste text]"],
  ["Writing", "writer", "Blog post", "Write a blog post about [topic] for [audience]. Include a strong hook, scannable sections, concrete examples and a call to action."],
  ["Career", "career", "Resume bullets", "Rewrite these resume bullets using the action + impact + metric format. Use [X%]-style placeholders for numbers I haven't given:\n\n[paste bullets]"],
  ["Career", "career", "Mock interview", "Run a mock interview for a [role] position. Ask one question at a time, wait for my answer, then give a score out of 10 and specific feedback."],
  ["Career", "career", "Salary negotiation", "Help me negotiate a salary offer of [amount] for [role] in [city]. Give a script, likely objections and my best responses."],
  ["Learning", "tutor", "Explain simply", "Explain [topic] to me step by step, starting from the basics. Use one analogy, one worked example, and finish with 3 practice questions."],
  ["Learning", "tutor", "Study plan", "Create a [number]-week study plan to learn [skill] with [hours] hours per week. Include weekly goals, resources and a final project."],
  ["Business", "business", "Launch plan", "Create a 30-day launch plan for [product] aimed at [customer]. Include channels, weekly milestones, budget and success metrics."],
  ["Business", "business", "SWOT + risks", "Run a SWOT analysis for [business idea], then list the top 5 risks with likelihood, impact and a mitigation for each."],
  ["Business", "business", "Pitch deck outline", "Outline a 10-slide investor pitch for [company]. For each slide give the key message and the data I need to provide."]
].map(([cat, mode, title, prompt]) => ({ cat, mode, title, prompt }));

/** Prompt library dialog: pick a ready-made expert prompt, fill the [brackets], send. */
export function createPrompts({ $, onPick }) {
  const dlg = $("#prompts"), list = $("#promptList"), tabs = $("#promptTabs"), search = $("#promptSearch");
  const cats = ["All", ...new Set(LIBRARY.map(p => p.cat))];
  let cat = "All";

  const open = () => { dlg.classList.replace("hidden", "grid"); render(); search.focus(); };
  const close = () => dlg.classList.replace("grid", "hidden");

  function render() {
    const q = search.value.trim().toLowerCase();
    tabs.innerHTML = cats.map(c => `<button type="button" data-cat="${c}" class="rounded-full border px-3 py-1 text-xs font-medium ${c === cat ? "border-indigo-600 bg-indigo-600 text-white" : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}">${c}</button>`).join("");
    const items = LIBRARY.filter(p => (cat === "All" || p.cat === cat) && (!q || (p.title + p.prompt).toLowerCase().includes(q)));
    list.innerHTML = items.length ? items.map(p => `<button type="button" data-i="${LIBRARY.indexOf(p)}" class="rounded-xl border border-zinc-200 p-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 dark:border-zinc-800 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/5">
        <span class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${p.cat}</span>
        <b class="mt-0.5 block text-sm font-medium">${esc(p.title)}</b>
        <span class="mt-1 line-clamp-2 text-xs text-zinc-500">${esc(p.prompt)}</span></button>`).join("")
      : `<p class="col-span-full py-8 text-center text-sm text-zinc-400">No prompts match.</p>`;
  }
  tabs.onclick = e => { const b = e.target.closest("[data-cat]"); if (b) { cat = b.dataset.cat; render(); } };
  list.onclick = e => { const b = e.target.closest("[data-i]"); if (b) { close(); onPick(LIBRARY[b.dataset.i]); } };
  search.oninput = render;
  $("#promptsClose").onclick = close;
  dlg.onclick = e => { if (e.target === dlg) close(); };
  return { open, close, get isOpen() { return dlg.classList.contains("grid"); } };
}
