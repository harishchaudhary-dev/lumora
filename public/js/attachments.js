import { esc, icon } from "./markdown.js";

const MAX_FILES = 4, MAX_BYTES = 4 * 1024 * 1024;
const BIN = /^(image\/(png|jpeg|webp|gif)|application\/pdf)$/;
const TEXT_EXT = /\.(txt|md|csv|tsv|json|jsx?|tsx?|py|html?|css|java|c|cpp|h|go|rs|sql|log|xml|ya?ml|sh|rb|php|toml|ini)$/i;
const toB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });

/** Attachment state + chips + file picker + drag/drop + paste + camera. */
export function createAttachments({ $, input, toast, onChange }) {
  let pending = [];

  function render() {
    $("#chips").innerHTML = pending.map((a, i) => `
      <div class="fade-in flex max-w-56 items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 py-1 pl-1 pr-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900">
        ${a.preview
          ? `<img src="${a.preview}" alt="" class="size-8 rounded object-cover">`
          : `<span class="grid size-8 place-items-center rounded bg-indigo-600 text-[10px] font-bold uppercase text-white">${esc((a.name.split(".").pop() || "file").slice(0, 4))}</span>`}
        <span class="truncate" title="${esc(a.name)}">${esc(a.name)}</span>
        <button type="button" data-i="${i}" class="grid size-5 shrink-0 place-items-center rounded text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100" aria-label="Remove ${esc(a.name)}">${icon("x", "size-3.5")}</button>
      </div>`).join("");
    onChange();
  }

  async function add(f) {
    if (pending.length >= MAX_FILES) return toast(`You can attach up to ${MAX_FILES} files per message.`);
    if (f.size > MAX_BYTES) return toast(`"${f.name}" is too large (max 4 MB).`);
    try {
      if (BIN.test(f.type)) {
        pending.push({ kind: "file", name: f.name, mime: f.type, data: await toB64(f), preview: f.type.startsWith("image/") ? URL.createObjectURL(f) : null });
      } else if (f.type.startsWith("text/") || TEXT_EXT.test(f.name)) {
        pending.push({ kind: "text", name: f.name, text: await f.text() });
      } else return toast(`"${f.name}" isn't supported. Try images, PDFs or text/code/CSV files.`);
    } catch { return toast(`Couldn't read "${f.name}".`); }
    render();
  }

  $("#chips").onclick = e => {
    const b = e.target.closest("button[data-i]"); if (!b) return;
    pending.splice(+b.dataset.i, 1); render();
  };
  $("#attach").onclick = () => $("#file").click();
  $("#file").onchange = async e => { for (const f of e.target.files) await add(f); e.target.value = ""; };

  input.addEventListener("paste", async e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); for (const f of files) await add(f); }
  });

  let depth = 0;
  const drop = $("#drop");
  addEventListener("dragenter", e => { if (e.dataTransfer?.types.includes("Files")) { depth++; drop.classList.replace("hidden", "grid"); } });
  addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.replace("grid", "hidden"); } });
  addEventListener("dragover", e => e.preventDefault());
  addEventListener("drop", async e => {
    e.preventDefault(); depth = 0; drop.classList.replace("grid", "hidden");
    for (const f of e.dataTransfer?.files || []) await add(f);
  });

  /* ---- camera ---- */
  let stream = null, facing = "environment";
  const cam = $("#cam");
  const stop = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };
  const close = () => { stop(); cam.classList.replace("grid", "hidden"); };
  async function start() {
    stop();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false });
      $("#video").srcObject = stream;
    } catch (e) {
      close();
      toast(e.name === "NotAllowedError" ? "Camera permission denied. Allow it from the lock icon in your browser's address bar."
        : e.name === "NotFoundError" ? "No camera found on this device." : "Couldn't start the camera.");
    }
  }
  $("#camBtn").onclick = () => {
    if (!navigator.mediaDevices?.getUserMedia) return toast("Camera isn't available here (it needs https:// or localhost).");
    cam.classList.replace("hidden", "grid"); start();
  };
  $("#camClose").onclick = close;
  $("#camFlip").onclick = () => { facing = facing === "user" ? "environment" : "user"; start(); };
  cam.onclick = e => { if (e.target === cam) close(); };
  addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  $("#shot").onclick = () => {
    const v = $("#video"); if (!v.videoWidth) return;
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    c.toBlob(async b => { close(); if (b) await add(new File([b], `photo-${Date.now()}.jpg`, { type: "image/jpeg" })); }, "image/jpeg", 0.9);
  };

  return {
    add,
    get count() { return pending.length; },
    /** Returns the pending attachments and clears the composer. */
    take() { const a = pending; pending = []; render(); return a; },
    clear() { pending = []; render(); },
    openPicker: () => $("#file").click()
  };
}
