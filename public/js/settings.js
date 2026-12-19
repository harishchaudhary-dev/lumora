/** Personalization pane: what Lumora should know about you and how it should answer. Tracks unsaved changes. */
export function createSettings({ $, toast, api, setText }) {
  const about = $("#setAbout"), style = $("#setStyle"), saveBtn = $("#setSave");
  let saved = { about: "", style: "" };

  const dirty = () => about.value !== saved.about || style.value !== saved.style;
  function refresh() {
    $("#setAboutN").textContent = about.value.length; $("#setStyleN").textContent = style.value.length;
    saveBtn.disabled = !dirty(); $("#setDirty").hidden = !dirty();
  }
  function fill(s) { saved = { about: s.about, style: s.style }; about.value = s.about; style.value = s.style; refresh(); }
  async function load() {
    try { fill(await (await api("/api/settings")).json()); } catch {}
  }
  about.oninput = style.oninput = refresh;
  $("#settingsForm").onsubmit = async e => {
    e.preventDefault();
    if (!dirty()) return;
    saveBtn.disabled = true;
    const r = await api("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ about: about.value, style: style.value }) });
    if (r.ok) { const s = await r.json(); fill(s); toast("Saved. Lumora will use this in every chat."); }
    else { toast("Couldn't save your instructions."); refresh(); }
  };
  return { load, fill, get dirty() { return dirty(); } };
}
