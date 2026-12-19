import { esc } from "./markdown.js";

const TABS = ["profile", "prefs", "personal", "plugins", "data", "shortcuts", "about"];
const ON = ["bg-white", "text-zinc-900", "shadow-sm", "dark:bg-zinc-700", "dark:text-white"];

/** Profile & settings hub: one dialog with tabs (profile, preferences, personalization, plugins, data & security…). */
export function createAccount({ $, api, toast, getModes, onTab = {}, onUserChange, onChatsCleared }) {
  const dlg = $("#hub");
  const json = (method, data) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  let info = null, tab = "profile";

  /* ---- dialog + tabs ---- */
  function show(name) {
    if (!TABS.includes(name)) name = "profile";
    tab = name;
    dlg.querySelectorAll("[data-pane]").forEach(p => (p.hidden = p.dataset.pane !== name));
    dlg.querySelectorAll("[data-tab]").forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle("bg-zinc-200/70", on); b.classList.toggle("dark:bg-zinc-800", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
    if (name === "profile" || name === "data" || name === "about") loadInfo();
    if (name === "prefs") syncPrefs();
    onTab[name]?.();
  }
  const open = (name = "profile") => { dlg.classList.replace("hidden", "grid"); show(name); };
  const close = () => dlg.classList.replace("grid", "hidden");
  $("#hubNav").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); };
  $("#hubClose").onclick = close;
  dlg.onmousedown = e => { if (e.target === dlg) close(); };

  /* ---- profile ---- */
  async function loadInfo() {
    const r = await api("/api/account"); if (!r.ok) return;
    info = await r.json();
    const initial = info.name.trim().charAt(0).toUpperCase() || "?";
    $("#pfAvatar").textContent = initial; $("#pfName").textContent = info.name; $("#pfEmail").textContent = $("#pfEmail2").textContent = info.email;
    if (document.activeElement !== $("#pfNameInput")) $("#pfNameInput").value = info.name;
    $("#pfSince").textContent = new Date(info.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    $("#pfStats").textContent = `${info.stats.chats} chats · ${info.stats.messages} messages`;
    const chip = t => `<span class="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium dark:bg-zinc-800">${esc(t)}</span>`;
    $("#pfMethods").innerHTML = [info.hasPassword && "Email & password", ...info.providers.map(p => p[0].toUpperCase() + p.slice(1))].filter(Boolean).map(chip).join("") || chip("Email");
    $("#abEngine").textContent = info.engine;
    $("#pwCurWrap").hidden = !info.hasPassword;
    $("#pwTitle").textContent = info.hasPassword ? "Change password" : "Set a password";
    $("#pwHint").textContent = info.hasPassword ? "At least 8 characters." : "You sign in with Google or GitHub. Add a password to also sign in with your email.";
  }
  $("#pfForm").onsubmit = async e => {
    e.preventDefault();
    const r = await api("/api/account", json("PATCH", { name: $("#pfNameInput").value }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || "Couldn't save your name.");
    onUserChange?.({ name: d.name }); toast("Profile updated."); loadInfo();
  };
  $("#pfKeys").onclick = () => $("#keysBtn").click();
  $("#pfLogout").onclick = () => $("#logout").click();

  /* ---- preferences ---- */
  const seg = name => dlg.querySelector(`[data-seg="${name}"]`);
  function markSeg(name, value) {
    seg(name).querySelectorAll("button").forEach(b => { const on = b.dataset.v === value; ON.forEach(c => b.classList.toggle(c, on)); });
  }
  function syncPrefs() {
    markSeg("theme", localStorage.theme || "system");
    markSeg("fs", localStorage.fs || "");
    $("#prEnter").checked = localStorage.enterSend !== "0";
    const sel = $("#prDefMode"), modes = getModes();
    if (!sel.options.length) sel.innerHTML = Object.entries(modes).map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join("");
    sel.value = localStorage.defaultMode || "general";
  }
  seg("theme").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.v === "system") localStorage.removeItem("theme"); else localStorage.theme = b.dataset.v;
    document.documentElement.classList.toggle("dark", (localStorage.theme || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")) === "dark");
    markSeg("theme", b.dataset.v);
  };
  seg("fs").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    localStorage.fs = b.dataset.v; document.documentElement.style.fontSize = b.dataset.v; markSeg("fs", b.dataset.v);
  };
  $("#prEnter").onchange = e => (localStorage.enterSend = e.target.checked ? "1" : "0");
  $("#prDefMode").onchange = e => { localStorage.defaultMode = e.target.value; toast("Default mode saved."); };

  /* ---- data & security ---- */
  $("#pwForm").onsubmit = async e => {
    e.preventDefault();
    if ($("#pwNew").value !== $("#pwNew2").value) return toast("The new passwords don't match.");
    const r = await api("/api/account/password", json("POST", { current: $("#pwCur").value, next: $("#pwNew").value }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || "Couldn't update the password.");
    $("#pwForm").reset(); toast("Password updated."); loadInfo();
  };
  $("#dtChats").onclick = async () => {
    if (!confirm("Delete ALL your chats? This can't be undone.")) return;
    const r = await api("/api/account/chats", { method: "DELETE" });
    if (!r.ok) return toast("Couldn't delete your chats.");
    onChatsCleared?.(); toast("All chats deleted."); loadInfo();
  };
  $("#delForm").onsubmit = async e => {
    e.preventDefault();
    if (!confirm("Permanently delete your account and everything in it?")) return;
    const r = await api("/api/account", json("DELETE", { confirm: $("#delConfirm").value }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || "Couldn't delete the account.");
    location.href = "/login";
  };

  return { open, close, get isOpen() { return dlg.classList.contains("grid"); } };
}
