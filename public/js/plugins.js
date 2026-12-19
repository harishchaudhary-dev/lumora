import { esc } from "./markdown.js";

/** Plugins pane: switch tools on or off. The choice is remembered in this browser and sent with each message. */
export function createPlugins({ $, api, onChange }) {
  const list = $("#plugList");
  let catalog = [];
  const saved = () => { try { return new Set(JSON.parse(localStorage.plugins || "[]")); } catch { return new Set(); } };
  const enabled = () => catalog.filter(p => saved().has(p.id)).map(p => p.id);

  function badge() { const n = enabled().length; $("#plugCount").hidden = !n; $("#plugCount").textContent = n; onChange?.(); }
  function render() {
    const on = saved();
    list.innerHTML = catalog.map(p => `<label class="flex cursor-pointer items-center justify-between gap-4 p-3.5">
      <span class="min-w-0"><b class="block text-sm font-medium">${esc(p.label)}</b><span class="text-xs text-zinc-500">${esc(p.description)}</span></span>
      <input type="checkbox" data-id="${p.id}" ${on.has(p.id) ? "checked" : ""} class="peer sr-only">
      <span class="relative h-6 w-11 shrink-0 rounded-full bg-zinc-300 transition peer-checked:bg-indigo-600 peer-focus-visible:ring-4 peer-focus-visible:ring-indigo-500/30 dark:bg-zinc-700 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5"></span>
    </label>`).join("");
  }
  list.onchange = e => {
    const s = saved(); e.target.checked ? s.add(e.target.dataset.id) : s.delete(e.target.dataset.id);
    localStorage.plugins = JSON.stringify([...s]); badge();
  };
  api("/api/plugins").then(r => r.json()).then(c => { catalog = c; badge(); }).catch(() => {});
  return { render, enabled };
}
