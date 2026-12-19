import { md, esc, icon, splitFollowups } from "./markdown.js";
import { createAttachments } from "./attachments.js";
import { createVoice } from "./voice.js";
import { createKeys } from "./keys.js";
import { createPrompts } from "./prompts.js";
import { createSettings } from "./settings.js";
import { createPlugins } from "./plugins.js";
import { createAccount } from "./account.js";
import { createPrefs } from "./prefs.js";

const $ = s => document.querySelector(s);
const chatEl = $("#chat"), thread = $("#thread"), q = $("#q"), send = $("#send"), body = document.body;
const state = { chatId: null, mode: "general", busy: false, modes: {}, chats: [], query: "", ctl: null };

/* ---------------------------------------------------------------- synced preferences */
let account, plugins;
const prefs = createPrefs({
  api: (...a) => api(...a),
  onStatus: k => account?.status(k),
  onApply: () => plugins?.badge()
});

/* ---------------------------------------------------------------- helpers */
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("opacity-0", "translate-y-3");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("opacity-0", "translate-y-3"), 4200);
}
const toBottom = () => (chatEl.scrollTop = chatEl.scrollHeight);
const api = async (url, opts) => {
  const r = await fetch(url, opts);
  if (r.status === 401) { location.href = "/login"; throw new Error("unauthorized"); }
  return r;
};
const json = (method, data) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const lang = () => prefs.get("voiceLang") || navigator.language || "en-US";

/* ---------------------------------------------------------------- composer */
function fit() {
  q.style.height = "auto";
  q.style.height = Math.min(q.scrollHeight, 192) + "px";
  send.disabled = !state.busy && !q.value.trim() && !attachments.count;
  send.title = send.ariaLabel = state.busy ? "Stop generating (Esc)" : "Send";
  $("#sendIcon").firstElementChild.setAttribute("href", `/icons.svg#i-${state.busy ? "stop" : "send"}`);
}
const stop = () => state.ctl?.abort();
const attachments = createAttachments({ $, input: q, toast, onChange: fit });
const voice = createVoice({ $, input: q, toast, getLang: lang, isBusy: () => state.busy, submit: () => submit(), onInput: fit });

q.addEventListener("input", fit);
q.addEventListener("keydown", e => {
  if (e.key !== "Enter" || e.isComposing) return;
  const plain = prefs.get("enterSend");                              // preference: Enter sends, or Ctrl+Enter sends
  if (plain ? !e.shiftKey : (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
});
$("#f").onsubmit = e => { e.preventDefault(); state.busy ? stop() : submit(); };

/* ---------------------------------------------------------------- layout: sidebar / theme / account */
const isDesktop = () => matchMedia("(min-width:1024px)").matches;
const setOpen = on => (body.dataset.open = String(on));
const setCollapsed = on => (body.dataset.collapsed = String(on));
$("#openSidebar").onclick = () => (isDesktop() ? setCollapsed(false) : setOpen(true));
$("#closeSidebar").onclick = () => (isDesktop() ? setCollapsed(true) : setOpen(false));
$("#scrim").onclick = () => setOpen(false);

$("#theme").onclick = () => prefs.set({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" });

api("/api/auth/me").then(r => r.json()).then(({ user }) => {
  $("#uname").textContent = user.name;
  $("#uemail").textContent = user.email;
  $("#uav").textContent = user.name.trim().charAt(0).toUpperCase();
});
$("#logout").onclick = async () => { await fetch("/api/auth/logout", { method: "POST" }); location.href = "/login"; };

/* ---------------------------------------------------------------- modes */
const modeBtn = $("#modeBtn"), modeMenu = $("#modeMenu");
const ITEM_ON = ["bg-zinc-100", "dark:bg-zinc-800", "font-medium"];

function setMode(id) {
  if (!state.modes[id]) return;
  state.mode = id;
  $("#modeLabel").textContent = state.modes[id];
  modeMenu.querySelectorAll("button").forEach(b => {
    const on = b.dataset.id === id;
    ITEM_ON.forEach(c => b.classList.toggle(c, on));
    b.querySelector("[data-check]").classList.toggle("invisible", !on);
  });
}
const prefsReady = prefs.load();
api("/api/modes").then(r => r.json()).then(async list => {
  modeMenu.innerHTML = list.map(m => {
    state.modes[m.id] = m.label;
    return `<button type="button" role="option" data-id="${m.id}" class="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
      <span>${esc(m.label)}</span><span data-check class="invisible text-indigo-600">${icon("check")}</span></button>`;
  }).join("");
  await prefsReady;
  setMode(prefs.get("defaultMode"));
  route();
});
modeBtn.onclick = e => { e.stopPropagation(); modeMenu.classList.toggle("hidden"); };
modeMenu.onclick = e => { const b = e.target.closest("button"); if (b) { setMode(b.dataset.id); modeMenu.classList.add("hidden"); q.focus(); } };
document.addEventListener("click", () => modeMenu.classList.add("hidden"));

/* ---------------------------------------------------------------- history sidebar */
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function groupLabel(ts) {
  const today = dayStart(Date.now()), d = dayStart(ts);
  if (d >= today) return "Today";
  if (d >= today - 864e5) return "Yesterday";
  if (d >= today - 7 * 864e5) return "Previous 7 days";
  if (d >= today - 30 * 864e5) return "Previous 30 days";
  return "Older";
}
function renderHistory() {
  const el = $("#history");
  if (!state.chats.length) {
    el.innerHTML = `<p class="px-3 py-6 text-center text-sm text-zinc-400">${state.query ? "No chats match your search." : "No chats yet. Start a conversation!"}</p>`;
    return;
  }
  let last = "", html = "";
  for (const c of state.chats) {
    const g = c.pinned ? "Pinned" : groupLabel(c.updatedAt);
    if (g !== last) { html += `<div class="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">${g}</div>`; last = g; }
    const on = c.id === state.chatId;
    html += `<div class="group relative" data-id="${c.id}">
      <button type="button" data-open class="block w-full truncate rounded-lg px-3 py-2 pr-24 text-left text-sm ${on ? "bg-zinc-200/70 font-medium dark:bg-zinc-800" : "text-zinc-700 hover:bg-zinc-200/50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"}" title="${esc(c.title)}">${esc(c.title)}</button>
      <div class="absolute right-1 top-1/2 flex -translate-y-1/2 gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <button type="button" data-pin aria-label="${c.pinned ? "Unpin chat" : "Pin chat"}" title="${c.pinned ? "Unpin" : "Pin"}" class="grid size-7 place-items-center rounded-md hover:bg-zinc-300/60 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100 ${c.pinned ? "text-indigo-600 dark:text-indigo-400" : "text-zinc-500"}">${icon("pin", "size-3.5")}</button>
        <button type="button" data-rename aria-label="Rename chat" class="grid size-7 place-items-center rounded-md text-zinc-500 hover:bg-zinc-300/60 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100">${icon("pencil", "size-3.5")}</button>
        <button type="button" data-delete aria-label="Delete chat" class="grid size-7 place-items-center rounded-md text-zinc-500 hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-500/20 dark:hover:text-red-400">${icon("trash", "size-3.5")}</button>
      </div></div>`;
  }
  el.innerHTML = html;
}
async function refreshHistory() {
  try {
    const r = await api("/api/chats?q=" + encodeURIComponent(state.query));
    state.chats = (await r.json()).chats; renderHistory();
  } catch {}
}
$("#history").onclick = async e => {
  const row = e.target.closest("[data-id]"); if (!row) return;
  const id = row.dataset.id, chat = state.chats.find(c => c.id === id);
  if (e.target.closest("[data-pin]")) {
    const r = await api("/api/chats/" + id, json("PATCH", { pinned: !chat.pinned }));
    if (r.ok) refreshHistory(); else toast("Couldn't update the chat.");
  } else if (e.target.closest("[data-rename]")) {
    const title = prompt("Rename chat", chat.title)?.trim();
    if (!title || title === chat.title) return;
    const r = await api("/api/chats/" + id, json("PATCH", { title }));
    if (r.ok) { if (id === state.chatId) $("#chatTitle").textContent = title; refreshHistory(); } else toast("Couldn't rename the chat.");
  } else if (e.target.closest("[data-delete]")) {
    if (!confirm(`Delete "${chat.title}"? This can't be undone.`)) return;
    const r = await api("/api/chats/" + id, { method: "DELETE" });
    if (!r.ok) return toast("Couldn't delete the chat.");
    if (id === state.chatId) newChat();
    refreshHistory();
  } else if (e.target.closest("[data-open]")) { openChat(id); setOpen(false); }
};
let searchTimer;
$("#search").addEventListener("input", e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.query = e.target.value; refreshHistory(); }, 250);
});

/* ---------------------------------------------------------------- messages */
function attChip(a) {
  if (a.audio) return `<div class="w-full max-w-72"><div class="mb-1 truncate text-xs text-zinc-500" title="${esc(a.name)}">${esc(a.name)}</div><audio controls preload="metadata" src="${a.audio}" class="h-10 w-full"></audio></div>`;
  if (a.video) return `<div class="w-full max-w-72"><div class="mb-1 truncate text-xs text-zinc-500" title="${esc(a.name)}">${esc(a.name)}</div><video controls preload="metadata" src="${a.video}" class="max-h-48 w-full rounded-lg bg-black"></video></div>`;
  if (a.src) return `<a href="${a.src}" target="_blank" rel="noopener"><img src="${a.src}" alt="${esc(a.name)}" class="max-h-40 max-w-56 rounded-lg border border-zinc-200 object-cover dark:border-zinc-700"></a>`;
  const tag = a.href ? "a" : "span", href = a.href ? ` href="${a.href}" target="_blank" rel="noopener"` : "";
  return `<${tag}${href} class="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white/60 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900/60">${icon("file", "size-3.5")}${esc(a.name)}</${tag}>`;
}
function addUser(text, atts = []) {
  const d = document.createElement("div");
  d.className = "fade-in group flex flex-col items-end py-3";
  d.innerHTML = `<div class="max-w-[85%] rounded-2xl bg-zinc-100 px-4 py-2.5 text-[15px] leading-relaxed dark:bg-zinc-800">
    ${atts.length ? `<div class="mb-2 flex flex-wrap gap-2">${atts.map(attChip).join("")}</div>` : ""}
    ${text ? `<div class="whitespace-pre-wrap break-words">${esc(text)}</div>` : ""}</div>
    ${text ? `<div class="mt-1 flex gap-1 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
      <button type="button" data-a="copy-user" class="${ACT}" title="Copy" aria-label="Copy your message">${icon("copy")}</button>
      <button type="button" data-a="reuse" class="${ACT}" title="Edit and resend" aria-label="Put this message back in the box">${icon("pencil")}</button></div>` : ""}`;
  d.querySelector('[data-a="copy-user"]')?.addEventListener("click", e => copyText(text, e.currentTarget));
  d.querySelector('[data-a="reuse"]')?.addEventListener("click", () => { q.value = text; fit(); q.focus(); q.setSelectionRange(text.length, text.length); });
  thread.append(d); toBottom();
}
/** Copies text (with a fallback for non-secure pages) and briefly turns the copy icon into a check mark. */
async function copyText(text, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {
    const t = Object.assign(document.createElement("textarea"), { value: text });
    t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); t.select();
    try { ok = document.execCommand("copy"); } catch {}
    t.remove();
  }
  toast(ok ? "Copied to clipboard" : "Couldn't copy. Select the text and press Ctrl+C.");
  if (!ok || !btn) return;
  btn.innerHTML = icon("check"); btn.classList.add("text-emerald-500");
  setTimeout(() => { btn.innerHTML = icon("copy"); btn.classList.remove("text-emerald-500"); }, 1500);
}
const PROSE = "prose prose-zinc max-w-none text-[15px] dark:prose-invert prose-p:leading-7 prose-headings:font-semibold prose-pre:m-0 prose-code:rounded prose-code:bg-zinc-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-[13px] prose-code:font-normal prose-code:before:content-none prose-code:after:content-none dark:prose-code:bg-zinc-800 prose-a:text-indigo-600 dark:prose-a:text-indigo-400 prose-table:text-sm";
function addBot(text = "") {
  const d = document.createElement("div");
  d.className = "fade-in flex gap-3 py-3";
  d.innerHTML = `<div class="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-indigo-600 text-xs font-bold text-white">L</div>
    <div class="min-w-0 flex-1"><div class="bubble ${PROSE}"><span class="caret"></span></div><div class="actions mt-1 flex gap-1"></div><div class="followups mt-3 flex flex-wrap gap-2"></div></div>`;
  thread.append(d);
  if (text) finishBot(d, text); else toBottom();
  return d;
}
/** Renders a finished reply: body, copy/read-aloud actions, and clickable follow-up suggestions. */
function finishBot(row, raw) {
  const { body, chips } = splitFollowups(raw);
  row.querySelector(".bubble").innerHTML = md(body);
  addActions(row, body);
  row.querySelector(".followups").innerHTML = chips.map(c =>
    `<button type="button" data-q="${esc(c)}" class="fade-in rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-left text-[13px] text-zinc-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-300">${esc(c)}</button>`).join("");
  return body;
}
thread.addEventListener("click", e => {
  const b = e.target.closest("[data-q]"); if (!b || state.busy) return;
  q.value = b.dataset.q; submit();
});
const ACT = "grid size-7 place-items-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100";
function addActions(row, text) {
  const a = row.querySelector(".actions");
  a.innerHTML = `<button type="button" data-a="copy" class="${ACT}" title="Copy" aria-label="Copy reply">${icon("copy")}</button>
    <button type="button" data-a="speak" class="${ACT}" title="Read aloud" aria-label="Read aloud">${icon("volume")}</button>
    <button type="button" data-a="regen" class="${ACT}" title="Regenerate" aria-label="Regenerate reply">${icon("refresh")}</button>`;
  a.onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.a === "copy") copyText(text, b);
    else if (b.dataset.a === "regen") submit(true);
    else voice.speak(text, b);
  };
}
thread.addEventListener("click", e => {
  const b = e.target.closest("[data-copy]"); if (!b) return;
  navigator.clipboard.writeText(b.closest(".not-prose").querySelector("code").textContent);
  const s = b.lastElementChild; s.textContent = "Copied"; setTimeout(() => (s.textContent = "Copy"), 1500);
});

/* ---------------------------------------------------------------- chat lifecycle */
const clearThread = () => thread.querySelectorAll(":scope > div:not(#welcome)").forEach(n => n.remove());
function setTitle(t) { $("#exportBtn").hidden = !t; $("#chatTitle").textContent = t || ""; document.title = t ? `${t} · Lumora` : "Lumora"; }

function newChat() {
  if (voice.active) voice.setVoice(false);
  voice.cancelSpeech(); attachments.clear();
  state.chatId = null; clearThread(); setTitle(""); setMode(prefs.get("defaultMode"));
  $("#welcome").classList.remove("hidden");
  history.replaceState(null, "", location.pathname);
  renderHistory(); q.focus();
}
$("#newchat").onclick = () => { newChat(); setOpen(false); };

async function openChat(id) {
  if (state.busy) return toast("Please wait for the current reply to finish.");
  const r = await api("/api/chats/" + id);
  if (!r.ok) { toast("That chat no longer exists."); return newChat(); }
  const { chat, messages } = await r.json();
  if (voice.active) voice.setVoice(false);
  voice.cancelSpeech(); attachments.clear();
  state.chatId = chat.id; setMode(chat.mode); setTitle(chat.title);
  clearThread(); $("#welcome").classList.add("hidden");
  for (const m of messages) {
    if (m.role === "user") {
      addUser(m.content, m.attachments.map(a => {
        const url = `/api/attachments/${a.id}`;
        if (a.kind !== "file") return { name: a.name };
        const type = a.mime.split("/")[0];
        return type === "image" ? { name: a.name, src: url } : type === "audio" ? { name: a.name, audio: url } : type === "video" ? { name: a.name, video: url } : { name: a.name, href: url };
      }));
    } else { const row = addBot(m.content); if (m !== messages.at(-1)) row.querySelector(".followups").innerHTML = ""; if (m !== messages.at(-1)) row.querySelector('[data-a="regen"]')?.remove(); }
  }
  history.replaceState(null, "", `#c=${chat.id}`);
  renderHistory(); toBottom();
}
function route() {
  const id = new URLSearchParams(location.hash.slice(1)).get("c");
  if (id && id !== state.chatId) openChat(id);
}
addEventListener("hashchange", route);

document.querySelectorAll(".suggest").forEach(b => (b.onclick = () => {
  if (b.dataset.mode) setMode(b.dataset.mode);
  if (b.dataset.act === "attach") return attachments.openPicker();
  q.value = b.dataset.p; submit();
}));

async function submit(regen = false) {
  const text = regen ? "" : q.value.trim();
  if (state.busy || (regen ? !state.chatId : !text && !attachments.count)) return;
  if (!regen && attachments.loading) return toast("Still reading your file… one moment.");
  voice.stopMic();
  const atts = regen ? [] : attachments.take();
  state.busy = true; state.ctl = new AbortController();
  if (!regen) { q.value = ""; $("#welcome").classList.add("hidden"); }
  fit();

  thread.querySelectorAll(".followups").forEach(f => (f.innerHTML = ""));
  thread.querySelectorAll('[data-a="regen"]').forEach(b => b.remove());
  if (regen) thread.lastElementChild?.remove();                       // replace the last reply
  else addUser(text, atts.map(a => ({ name: a.name, src: a.preview, audio: a.media?.kind === "audio" ? a.media.url : null, video: a.media?.kind === "video" ? a.media.url : null })));
  const row = addBot(), bub = row.querySelector(".bubble");
  let acc = "", ok = false;
  try {
    const payload = regen ? { chatId: state.chatId, mode: state.mode, regenerate: true, plugins: plugins.enabled() } : {
      chatId: state.chatId, mode: state.mode, content: text, plugins: plugins.enabled(),
      files: atts.filter(a => a.kind === "file").map(({ name, mime, data }) => ({ name, mime, data })),
      texts: atts.filter(a => a.kind === "text").map(({ name, text }) => ({ name, text }))
    };
    const r = await api("/api/chat", { ...json("POST", payload), signal: state.ctl.signal });
    if (!r.ok) { bub.textContent = (await r.json().catch(() => ({}))).error || "Something went wrong."; voice.afterError(); return; }

    const newId = r.headers.get("X-Chat-Id");
    if (newId && newId !== state.chatId) {
      state.chatId = newId;
      setTitle(decodeURIComponent(r.headers.get("X-Chat-Title") || ""));
      history.replaceState(null, "", `#c=${newId}`);
    }
    const rd = r.body.getReader(), dec = new TextDecoder();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      acc += dec.decode(value, { stream: true });
      bub.innerHTML = md(splitFollowups(acc, true).body) + '<span class="caret"></span>'; toBottom();
    }
    ok = true;
  } catch (e) {
    if (e.name === "AbortError") {                                    // user pressed Stop: keep what was written
      if (acc.trim()) { finishBot(row, acc); row.querySelector(".followups").innerHTML = ""; }
      else bub.innerHTML = '<span class="text-zinc-400">Stopped.</span>';
    } else if (e.message !== "unauthorized") { bub.textContent = "Network error. Please try again."; voice.afterError(); }
  } finally {
    if (ok) { const spoken = finishBot(row, acc); toBottom(); voice.afterReply(spoken); }
    state.busy = false; state.ctl = null; fit(); q.focus(); refreshHistory();
  }
}

/* ---------------------------------------------------------------- Lumora 2.0 extras */
const prompts = createPrompts({
  $, onPick: p => {
    setMode(p.mode); q.value = p.prompt; fit(); q.focus(); setOpen(false);
    const i = p.prompt.indexOf("["), j = p.prompt.indexOf("]", i);
    if (i >= 0 && j > i) q.setSelectionRange(i, j + 1);               // select the first placeholder
  }
});
const settings = createSettings({ $, toast, api });
plugins = createPlugins({ $, api, prefs });
account = createAccount({
  $, api, toast, prefs, getModes: () => state.modes, isDirty: () => settings.dirty,
  onTab: { personal: settings.load, plugins: plugins.render },
  onUserChange: ({ name }) => { $("#uname").textContent = name; $("#uav").textContent = name.trim().charAt(0).toUpperCase(); },
  onChatsCleared: () => { newChat(); refreshHistory(); }
});
$("#promptsBtn").onclick = $("#welcomePrompts").onclick = () => { setOpen(false); prompts.open(); };
$("#settingsBtn").onclick = () => { setOpen(false); account.open("personal"); };
$("#plugBtn").onclick = () => account.open("plugins");
$("#profileBtn").onclick = () => { setOpen(false); account.open("profile"); };

$("#exportBtn").onclick = async () => {
  if (!state.chatId) return;
  const r = await api("/api/chats/" + state.chatId);
  if (!r.ok) return toast("Couldn't export the chat.");
  const { chat, messages } = await r.json();
  const md_ = `# ${chat.title}\n\n_Exported from Lumora 2.0 on ${new Date().toLocaleString()}_\n\n` + messages.map(m => {
    const body = m.role === "assistant" ? splitFollowups(m.content).body : m.content;
    const files = m.attachments.length ? `\n\n_Attachments: ${m.attachments.map(a => a.name).join(", ")}_` : "";
    return `## ${m.role === "user" ? "You" : "Lumora"}\n\n${body}${files}`;
  }).join("\n\n---\n\n") + "\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([md_], { type: "text/markdown" }));
  a.download = (chat.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 50) || "chat") + ".md";
  a.click(); URL.revokeObjectURL(a.href);
};

addEventListener("keydown", e => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(true); setCollapsed(false); $("#search").focus(); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); newChat(); }
  else if (e.key === "Escape") {
    if (prompts.isOpen) prompts.close();
    else if (account.isOpen) account.close();
    else if (state.busy) stop();
  }
});

createKeys({ $, toast, api });
fit();
refreshHistory();
