import { esc, icon } from "./markdown.js";

const fmtSize = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const toB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });
const extOf = name => (name.includes(".") ? name.split(".").pop() : "").toLowerCase();

/** What the user attached, by category (decides the chip colour and label). */
const CATS = { image: "IMG", audio: "AUD", video: "VID", pdf: "PDF", doc: "DOC", sheet: "XLS", slides: "PPT", zip: "ZIP", text: "TXT", file: "FILE" };
function category(name, mime) {
  const e = extOf(name);
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (e === "pdf") return "pdf";
  if (["docx", "odt", "rtf"].includes(e)) return "doc";
  if (["xlsx", "ods", "csv", "tsv"].includes(e)) return "sheet";
  if (["pptx", "odp"].includes(e)) return "slides";
  if (e === "zip") return "zip";
  return "text";
}

/** Attachment state + chips + file picker + drag/drop + paste + camera. File rules come from the server (/api/attachment-types). */
export function createAttachments({ $, input, toast, onChange }) {
  let pending = [];
  let types = { maxFiles: 6, maxFileBytes: 9 * 1048576, maxTotalBytes: 14 * 1048576, maxTextBytes: 4 * 1048576, extMime: {}, textExt: [], legacy: {} };
  fetch("/api/attachment-types").then(r => r.ok && r.json()).then(t => {
    if (!t) return;
    types = t;
    $("#file").accept = ["image/*", "audio/*", "video/*", "text/*", "application/pdf", ...Object.keys(t.extMime).map(e => "." + e), ...t.textExt.map(e => "." + e)].join(",");
  }).catch(() => {});

  const totalBytes = () => pending.reduce((n, a) => n + (a.kind === "file" ? a.size : 0), 0);

  function render() {
    $("#chips").innerHTML = pending.map((a, i) => `
      <div class="fade-in flex max-w-64 items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 py-1 pl-1 pr-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900 ${a.loading ? "animate-pulse" : ""}">
        ${a.preview
          ? `<img src="${a.preview}" alt="" class="size-9 rounded object-cover">`
          : `<span class="grid size-9 shrink-0 place-items-center rounded bg-indigo-600 text-[10px] font-bold text-white">${CATS[a.cat] || "FILE"}</span>`}
        <span class="min-w-0 leading-tight"><span class="block truncate font-medium" title="${esc(a.name)}">${esc(a.name)}</span><span class="text-zinc-400">${a.loading ? "Reading…" : fmtSize(a.size)}</span></span>
        <button type="button" data-i="${i}" class="grid size-5 shrink-0 place-items-center rounded text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100" aria-label="Remove ${esc(a.name)}">${icon("x", "size-3.5")}</button>
      </div>`).join("");
    onChange();
  }

  /** "text" (read in the browser), "file" (sent as bytes; the server reads it) or null (unsupported). */
  async function classify(f) {
    const e = extOf(f.name), mime = f.type || "";
    if (types.legacy[e]) throw new Error(`“${f.name}” is an old .${e} file, which can't be read. Open it and save as ${types.legacy[e]}, then attach that.`);
    if (e in types.extMime) return "file";                                   // known binary formats first (xlsx/docx mimes contain "xml")
    if (types.textExt.includes(e) || mime.startsWith("text/") || /^application\/(json|xml|javascript|x-sh|x-yaml|yaml)$|\+(xml|json)$/.test(mime)) return "text";
    if (/^(image|audio|video)\//.test(mime) || mime === "application/pdf") return "file";
    const head = new Uint8Array(await f.slice(0, 4096).arrayBuffer());   // unknown extension: plain text is still fine
    if (!head.includes(0)) { try { new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true }); return "text"; } catch {} }
    return null;
  }

  async function add(f) {
    if (pending.length >= types.maxFiles) return toast(`You can attach up to ${types.maxFiles} files per message.`);
    let kind;
    try { kind = await classify(f); } catch (e) { return toast(e.message); }
    if (!kind) return toast(`“${f.name}” isn't a supported file type. Try images, PDF, audio, video, Word, Excel, PowerPoint, ZIP, or text/code files.`);
    if (kind === "text" && f.size > types.maxTextBytes) return toast(`“${f.name}” is too large to read as text (max ${fmtSize(types.maxTextBytes)}).`);
    if (kind === "file" && f.size > types.maxFileBytes) return toast(`“${f.name}” is ${fmtSize(f.size)}. The limit is ${fmtSize(types.maxFileBytes)} per file.`);
    if (kind === "file" && totalBytes() + f.size > types.maxTotalBytes) return toast(`Attachments can total ${fmtSize(types.maxTotalBytes)} per message.`);

    const mime = f.type && f.type !== "application/octet-stream" ? f.type : types.extMime[extOf(f.name)] || "";
    const entry = { kind, name: f.name, size: f.size, cat: category(f.name, mime), loading: true };
    pending.push(entry); render();
    try {
      if (kind === "text") entry.text = await f.text();
      else {
        entry.data = await toB64(f); entry.mime = mime;
        if (entry.cat === "image" && !/heic|heif/.test(mime)) entry.preview = URL.createObjectURL(f);
        if (entry.cat === "audio" || entry.cat === "video") entry.media = { kind: entry.cat, url: URL.createObjectURL(f) };
      }
      entry.loading = false;
    } catch { pending = pending.filter(a => a !== entry); toast(`Couldn't read “${f.name}”.`); }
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
    get loading() { return pending.some(a => a.loading); },
    /** Returns the pending attachments and clears the composer. */
    take() { const a = pending.filter(x => !x.loading); pending = []; render(); return a; },
    clear() { pending = []; render(); },
    openPicker: () => $("#file").click()
  };
}
