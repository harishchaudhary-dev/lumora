/** Personalization pane: what Lumora should know about you and how it should answer. */
export function createSettings({ $, toast, api }) {
  const about = $("#setAbout"), style = $("#setStyle");
  const count = () => { $("#setAboutN").textContent = about.value.length; $("#setStyleN").textContent = style.value.length; };

  async function load() {
    try { const s = await (await api("/api/settings")).json(); about.value = s.about; style.value = s.style; count(); } catch {}
  }
  about.oninput = style.oninput = count;
  $("#settingsForm").onsubmit = async e => {
    e.preventDefault();
    const r = await api("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ about: about.value, style: style.value }) });
    toast(r.ok ? "Saved. Lumora will use this in every chat." : "Couldn't save your instructions.");
  };
  return { load };
}
