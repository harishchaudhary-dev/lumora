/**
 * Preferences, synced to the server so they follow you to every device.
 * localStorage is only a cache so the page paints with the right theme and text size before the server answers.
 */
export const DEFAULTS = { theme: "system", fontSize: "", defaultMode: "general", enterSend: true, voiceLang: "", followups: true, length: "balanced", tone: "default", plugins: [] };

export function createPrefs({ api, onStatus = () => {}, onApply = () => {} }) {
  let prefs = { ...DEFAULTS };
  try { Object.assign(prefs, JSON.parse(localStorage.prefs || "{}")); } catch {}
  let pending = {}, timer, saving = Promise.resolve();

  const dark = () => prefs.theme === "dark" || (prefs.theme === "system" && matchMedia("(prefers-color-scheme:dark)").matches);
  function apply() {
    document.documentElement.classList.toggle("dark", dark());
    document.documentElement.style.fontSize = prefs.fontSize;
    // keep the tiny inline script in <head> in sync (it runs before this module loads)
    prefs.theme === "system" ? localStorage.removeItem("theme") : (localStorage.theme = prefs.theme);
    localStorage.fs = prefs.fontSize;
    localStorage.prefs = JSON.stringify(prefs);
    onApply(prefs);
  }
  matchMedia("(prefers-color-scheme:dark)").addEventListener("change", () => prefs.theme === "system" && apply());

  async function flush() {
    const body = pending; pending = {};
    if (!Object.keys(body).length) return;
    onStatus("saving");
    try {
      const r = await api("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefs: body }) });
      if (!r.ok) throw new Error();
      onStatus("saved");
    } catch (e) { if (e.message !== "unauthorized") onStatus("error"); }
  }

  return {
    get: k => prefs[k],
    all: () => ({ ...prefs }),
    /** Changes apply instantly; the save to the server is batched. */
    set(patch) {
      Object.assign(prefs, patch); Object.assign(pending, patch); apply();
      clearTimeout(timer); timer = setTimeout(() => { saving = saving.then(flush); }, 350);
    },
    async reset() {
      prefs = { ...DEFAULTS }; pending = {}; apply(); onStatus("saving");
      const r = await api("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reset: true }) });
      onStatus(r.ok ? "saved" : "error");
    },
    /** Loads the server copy (the source of truth) and returns the personalization text too. */
    async load() {
      try {
        const s = await (await api("/api/settings")).json();
        prefs = { ...DEFAULTS, ...s.prefs }; apply();
        return s;
      } catch { apply(); return null; }
    },
    apply
  };
}
