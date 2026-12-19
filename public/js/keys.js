import { esc, icon } from "./markdown.js";

/** API-keys dialog: create, list and revoke Lumora keys. */
export function createKeys({ $, toast, api }) {
  const dlg = $("#keys");
  const open = () => { dlg.classList.replace("hidden", "grid"); $("#newKey").hidden = true; $("#keySnippet").textContent = snippet("lum_YOUR_KEY"); load(); $("#keyName").focus(); };
  const close = () => dlg.classList.replace("grid", "hidden");

  const snippet = key => `curl ${location.origin}/v1/chat \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"message": "Explain recursion in one sentence", "mode": "tutor"}'

# → {"mode":"tutor","reply":"...","refused":false}`;

  const ago = t => {
    if (!t) return "never used";
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "used just now" : m < 60 ? `used ${m} min ago` : m < 1440 ? `used ${Math.round(m / 60)} h ago` : `used ${Math.round(m / 1440)} d ago`;
  };

  async function load() {
    const r = await api("/api/keys");
    const { keys } = await r.json();
    $("#keyList").innerHTML = keys.length ? keys.map(k => `
      <div class="flex items-center gap-3 px-3 py-2.5">
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-medium">${esc(k.name)}</div>
          <div class="text-xs text-zinc-500"><span class="font-mono">${esc(k.prefix)}…</span> · created ${new Date(k.createdAt).toLocaleDateString()} · ${ago(k.lastUsedAt)}</div>
        </div>
        <button data-revoke="${k.id}" class="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400">${icon("trash", "size-3.5")}Revoke</button>
      </div>`).join("")
      : `<p class="px-3 py-5 text-center text-sm text-zinc-400">No API keys yet.</p>`;
  }

  $("#keyForm").onsubmit = async e => {
    e.preventDefault();
    const r = await api("/api/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: $("#keyName").value }) });
    const data = await r.json();
    if (!r.ok) return toast(data.error || "Couldn't create the key.");
    $("#keyName").value = "";
    $("#newKeyValue").textContent = data.key.key;
    $("#newKey").hidden = false;
    $("#keySnippet").textContent = snippet(data.key.key);
    load();
  };
  $("#copyKey").onclick = () => { navigator.clipboard.writeText($("#newKeyValue").textContent); toast("Key copied"); };
  $("#keyList").onclick = async e => {
    const b = e.target.closest("[data-revoke]"); if (!b) return;
    if (!confirm("Revoke this key? Anything using it will stop working immediately.")) return;
    const r = await api("/api/keys/" + b.dataset.revoke, { method: "DELETE" });
    r.ok ? (toast("Key revoked"), load()) : toast("Couldn't revoke the key.");
  };

  $("#keysBtn").onclick = open;
  $("#keysClose").onclick = close;
  dlg.onclick = e => { if (e.target === dlg) close(); };
  addEventListener("keydown", e => { if (e.key === "Escape") close(); });
}
