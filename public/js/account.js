import { esc } from "./markdown.js";

const TABS = ["profile", "prefs", "personal", "plugins", "data", "shortcuts", "about"];
const ON = ["bg-white", "text-zinc-900", "shadow-sm", "dark:bg-zinc-700", "dark:text-white"];
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Profile & settings hub: tabbed dialog with synced preferences, unsaved-change protection and focus management. */
export function createAccount({ $, api, toast, prefs, getModes, isDirty = () => false, onTab = {}, onUserChange, onChatsCleared }) {
  const dlg = $("#hub");
  const json = (method, data) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  let info = null, opener = null, statusTimer;

  /* ---- save status (shared by every synced preference) ---- */
  function status(kind) {
    const el = $("#hubStatus");
    clearTimeout(statusTimer);
    el.textContent = { saving: "Saving…", saved: "✓ Saved", error: "Couldn't save. Check your connection." }[kind] || "";
    el.classList.toggle("text-red-500", kind === "error"); el.classList.toggle("text-zinc-400", kind !== "error");
    el.style.opacity = kind ? 1 : 0;
    if (kind === "saved") statusTimer = setTimeout(() => (el.style.opacity = 0), 1800);
  }

  /* ---- dialog, tabs, focus ---- */
  const tabs = () => [...dlg.querySelectorAll("[data-tab]")];
  tabs().forEach(b => { b.setAttribute("role", "tab"); b.id = "tab-" + b.dataset.tab; });
  dlg.querySelectorAll("[data-pane]").forEach(p => { p.setAttribute("role", "tabpanel"); p.setAttribute("aria-labelledby", "tab-" + p.dataset.pane); });

  function show(name, focusTab = false) {
    if (!TABS.includes(name)) name = "profile";
    dlg.querySelectorAll("[data-pane]").forEach(p => (p.hidden = p.dataset.pane !== name));
    tabs().forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle("bg-zinc-200/70", on); b.classList.toggle("dark:bg-zinc-800", on);
      b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1;
      if (on && focusTab) b.focus();
    });
    if (name === "profile" || name === "data" || name === "about") loadInfo();
    if (name === "prefs") syncPrefs();
    onTab[name]?.();
  }
  function open(name = "profile") {
    opener = document.activeElement;
    dlg.classList.replace("hidden", "grid"); show(name);
    (dlg.querySelector(`[data-tab="${name}"]`) || dlg).focus();
  }
  function close(force = false) {
    if (!force && isDirty() && !confirm("You have unsaved changes. Discard them?")) return;
    dlg.classList.replace("grid", "hidden");
    opener?.focus?.(); opener = null;
  }
  $("#hubNav").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); };
  $("#hubNav").onkeydown = e => {                                   // arrow keys move between tabs
    const i = tabs().findIndex(b => b === document.activeElement);
    if (i < 0 || !["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const n = e.key === "Home" ? 0 : e.key === "End" ? tabs().length - 1 : (i + (/Down|Right/.test(e.key) ? 1 : -1) + tabs().length) % tabs().length;
    show(tabs()[n].dataset.tab, true);
  };
  dlg.addEventListener("keydown", e => {                            // keep Tab inside the dialog
    if (e.key !== "Tab") return;
    const els = [...dlg.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
    if (!els.length) return;
    const first = els[0], last = els.at(-1);
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dlg)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  dlg.tabIndex = -1;
  $("#hubClose").onclick = () => close();
  dlg.onmousedown = e => { if (e.target === dlg) close(); };

  /* ---- profile ---- */
  const nameChanged = () => info && $("#pfNameInput").value.trim() !== info.name;
  async function loadInfo() {
    const r = await api("/api/account"); if (!r.ok) return;
    info = await r.json();
    $("#pfAvatar").textContent = info.name.trim().charAt(0).toUpperCase() || "?";
    $("#pfName").textContent = info.name; $("#pfEmail").textContent = $("#pfEmail2").textContent = info.email;
    if (document.activeElement !== $("#pfNameInput")) $("#pfNameInput").value = info.name;
    $("#pfSave").disabled = !nameChanged();
    $("#pfSince").textContent = new Date(info.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    $("#pfStats").textContent = `${info.stats.chats} chats · ${info.stats.messages} messages`;
    const chip = t => `<span class="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium dark:bg-zinc-800">${esc(t)}</span>`;
    $("#pfMethods").innerHTML = [info.hasPassword && "Email & password", ...info.providers.map(p => p[0].toUpperCase() + p.slice(1))].filter(Boolean).map(chip).join("") || chip("Email");
    $("#abEngine").textContent = info.engine;
    $("#pwCurWrap").hidden = !info.hasPassword; $("#pwCur").required = info.hasPassword;
    $("#pwTitle").textContent = info.hasPassword ? "Change password" : "Set a password";
    $("#pwHint").textContent = info.hasPassword ? "At least 8 characters. Other devices will be signed out." : "You sign in with Google or GitHub. Add a password to also sign in with your email.";
  }
  $("#pfNameInput").oninput = () => ($("#pfSave").disabled = !nameChanged());
  $("#pfForm").onsubmit = async e => {
    e.preventDefault();
    if (!nameChanged()) return;
    $("#pfSave").disabled = true;
    const r = await api("/api/account", json("PATCH", { name: $("#pfNameInput").value }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { $("#pfSave").disabled = false; return toast(d.error || "Couldn't save your name."); }
    onUserChange?.({ name: d.name }); toast("Profile updated."); loadInfo();
  };
  $("#pfKeys").onclick = () => $("#keysBtn").click();
  $("#pfLogout").onclick = () => $("#logout").click();

  /* ---- preferences (each change applies instantly and syncs to your account) ---- */
  const seg = name => dlg.querySelector(`[data-seg="${name}"]`);
  function markSeg(name, value) {
    seg(name).querySelectorAll("button").forEach(b => {
      const on = b.dataset.v === value;
      ON.forEach(c => b.classList.toggle(c, on)); b.setAttribute("aria-checked", on);
    });
  }
  function syncPrefs() {
    markSeg("theme", prefs.get("theme")); markSeg("fs", prefs.get("fontSize")); markSeg("length", prefs.get("length"));
    $("#prEnter").checked = prefs.get("enterSend"); $("#prFollow").checked = prefs.get("followups");
    $("#prTone").value = prefs.get("tone"); $("#vlang").value = prefs.get("voiceLang");
    const sel = $("#prDefMode"), modes = getModes();
    sel.innerHTML = Object.entries(modes).map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join("");
    sel.value = prefs.get("defaultMode");
  }
  const bindSeg = (name, key) => (seg(name).onclick = e => { const b = e.target.closest("button"); if (b) { prefs.set({ [key]: b.dataset.v }); markSeg(name, b.dataset.v); } });
  bindSeg("theme", "theme"); bindSeg("fs", "fontSize"); bindSeg("length", "length");
  $("#prEnter").onchange = e => prefs.set({ enterSend: e.target.checked });
  $("#prFollow").onchange = e => prefs.set({ followups: e.target.checked });
  $("#prTone").onchange = e => prefs.set({ tone: e.target.value });
  $("#prDefMode").onchange = e => prefs.set({ defaultMode: e.target.value });
  $("#vlang").onchange = e => prefs.set({ voiceLang: e.target.value });
  $("#prReset").onclick = async () => {
    if (!confirm("Reset all preferences to their defaults? Your custom instructions are kept.")) return;
    await prefs.reset(); syncPrefs();
  };

  /* ---- data & security ---- */
  $("#pwForm").onsubmit = async e => {
    e.preventDefault();
    if ($("#pwNew").value !== $("#pwNew2").value) return toast("The new passwords don't match.");
    const r = await api("/api/account/password", json("POST", { current: $("#pwCur").value, next: $("#pwNew").value }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || "Couldn't update the password.");
    $("#pwForm").reset(); toast("Password updated. Other devices were signed out."); loadInfo();
  };
  $("#dtSignOutAll").onclick = async () => {
    if (!confirm("Sign out of every device? You'll stay signed in here.")) return;
    const r = await api("/api/account/sign-out-everywhere", { method: "POST" });
    toast(r.ok ? "Signed out of all other devices." : "Couldn't sign out other devices.");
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
    localStorage.clear(); location.href = "/login";
  };

  return { open, close, status, get isOpen() { return dlg.classList.contains("grid"); } };
}
