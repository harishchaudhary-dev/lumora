"""Attachment intake: decides what each uploaded file is, validates it, and turns it into something the model can use.

  native   sent to the model as-is        images, PDF, audio, video
  extract  converted to text on server    Word, Excel, PowerPoint, OpenDocument, RTF, notebooks, ZIP
  text     read as text (CSV gets an exact computed profile)   code, logs, JSON, Markdown, …
"""
import base64
import re

from .analyze import profile_csv
from .errors import ApiError
from .extract import READERS, TEXT_EXT, ExtractError

MAX_FILES = 6
MAX_RAW_FILE = 9 * 1024 * 1024               # per file, before base64
MAX_RAW_TOTAL = 14 * 1024 * 1024             # per message (Gemini accepts about 20 MB per request in total)
MAX_B64 = MAX_RAW_FILE * 4 // 3 + 8
MAX_TEXT, MAX_TEXT_IN = 60_000, 4_200_000    # characters shown per file / accepted per text file
MAX_TEXT_TOTAL = 240_000                     # characters of attached text per message, across all files

# extension -> mime, for files the model reads directly
NATIVE = {
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif",
    "heic": "image/heic", "heif": "image/heif", "pdf": "application/pdf",
    "mp3": "audio/mp3", "wav": "audio/wav", "ogg": "audio/ogg", "oga": "audio/ogg", "flac": "audio/flac", "aac": "audio/aac",
    "m4a": "audio/aac", "aiff": "audio/aiff",
    "mp4": "video/mp4", "mpeg": "video/mpeg", "mpg": "video/mpeg", "mov": "video/mov", "avi": "video/avi",
    "webm": "video/webm", "wmv": "video/wmv", "3gp": "video/3gpp", "flv": "video/x-flv",
}
NATIVE_MIMES = set(NATIVE.values()) | {"audio/mpeg", "audio/x-wav", "audio/wave", "audio/x-m4a", "audio/mp4", "video/quicktime", "audio/x-flac"}
MIME_ALIASES = {"audio/mpeg": "audio/mp3", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/x-m4a": "audio/aac",
                "audio/mp4": "audio/aac", "video/quicktime": "video/mov", "audio/x-flac": "audio/flac", "image/jpg": "image/jpeg"}
EXTRACT_EXT = set(READERS)
LEGACY = {"doc": ".docx", "xls": ".xlsx", "ppt": ".pptx"}   # old binary Office formats we cannot read
MAGIC = {"image/png": [b"\x89PNG"], "image/jpeg": [b"\xff\xd8\xff"], "image/gif": [b"GIF8"], "application/pdf": [b"%PDF"],
         "image/webp": [b"RIFF"], "image/heic": [b"\x00\x00"], "image/heif": [b"\x00\x00"]}
ZIPPED = {"docx", "xlsx", "pptx", "odt", "ods", "odp", "zip"}
_B64 = re.compile(r"^[A-Za-z0-9+/]*={0,2}$")


def _ext(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def limits() -> dict:
    """What the browser may offer in the file picker (served at /api/attachment-types)."""
    ext_mime = {**NATIVE, **{e: "application/octet-stream" for e in EXTRACT_EXT}}
    return {"maxFiles": MAX_FILES, "maxFileBytes": MAX_RAW_FILE, "maxTotalBytes": MAX_RAW_TOTAL, "maxTextBytes": MAX_TEXT_IN,
            "extMime": ext_mime, "textExt": sorted(TEXT_EXT), "legacy": LEGACY}


def _fail(name: str, why: str):
    raise ApiError(f"“{name}”: {why}")


def _classify(name: str, mime: str):
    ext = _ext(name)
    mime = MIME_ALIASES.get((mime or "").lower(), (mime or "").lower())
    if ext in EXTRACT_EXT:
        return "extract", ext
    if ext in NATIVE:
        return "native", NATIVE[ext] if mime in ("", "application/octet-stream") or mime not in NATIVE_MIMES else mime
    if mime in NATIVE_MIMES:
        return "native", mime
    if ext in LEGACY:
        _fail(name, f"old binary .{ext} files can't be read. Open it and save as {LEGACY[ext]}, then attach that.")
    return None, None


def parse_attachments(body: dict) -> dict:
    """Validates the files/texts in a request body. Returns {"files": [...native...], "texts": [{name, text, limit}]}.
    Raises ApiError with a message naming the offending file."""
    raw_files = body.get("files") if isinstance(body.get("files"), list) else []
    raw_texts = body.get("texts") if isinstance(body.get("texts"), list) else []
    if len(raw_files) + len(raw_texts) > MAX_FILES:
        raise ApiError(f"You can attach up to {MAX_FILES} files per message.")

    files, texts, total = [], [], 0
    for f in raw_files:
        if not isinstance(f, dict) or not isinstance(f.get("data"), str):
            raise ApiError("Unsupported attachment.")
        name = str(f.get("name") or "file")[:100]
        data = f["data"]
        if len(data) > MAX_B64:
            _fail(name, f"too large (max {MAX_RAW_FILE // 1048576} MB per file).")
        if not _B64.match(data):
            _fail(name, "the file data is not valid.")
        kind, what = _classify(name, str(f.get("mime") or ""))
        if kind is None:
            _fail(name, "this file type isn't supported. Try images, PDF, audio, video, Word, Excel, PowerPoint, ZIP, or text/code files.")
        raw = base64.b64decode(data, validate=False)
        total += len(raw)
        if total > MAX_RAW_TOTAL:
            raise ApiError(f"The attachments are too large together (max {MAX_RAW_TOTAL // 1048576} MB per message).")
        if kind == "native":
            sig = MAGIC.get(what)
            if sig and not any(raw.startswith(s) for s in sig):
                _fail(name, f"the content doesn't look like a real {what.split('/')[1].upper()} file.")
            files.append({"name": name, "mime": what, "data": data})
            continue
        if _ext(name) in ZIPPED and not raw.startswith(b"PK"):
            _fail(name, "it isn't a valid file of that type (it may be corrupted or password-protected).")
        try:
            parts = READERS[what](raw)
        except ExtractError as e:
            _fail(name, str(e))
        except Exception:
            _fail(name, "it couldn't be read. It may be corrupted or in an unusual format.")
        base = name.rsplit(".", 1)[0]
        for p in parts[:30]:
            label = p["name"]
            texts.append({"name": name if label in ("document", "presentation", "notebook") else (f"{base} — {label}" if label.endswith(".csv") else f"{name} › {label}"),
                          "text": p["text"][:MAX_TEXT_IN], "note": p.get("note", "")})

    for t in raw_texts:
        if isinstance(t, dict):
            texts.append({"name": str(t.get("name") or "file")[:100], "text": str(t.get("text") or "")[:MAX_TEXT_IN], "note": ""})

    budget = MAX_TEXT_TOTAL                      # keeps one message from flooding the context window
    for t in texts:
        t["limit"] = max(0, min(MAX_TEXT, budget))
        budget -= min(len(t["text"]), t["limit"])
    return {"files": files, "texts": texts}


def text_block(name: str, text: str, limit: int = MAX_TEXT, note: str = "") -> str:
    """One prepared block (with an exact computed profile for CSV/TSV) that is stored once and reused on follow-ups."""
    profile = profile_csv(name, text) if re.search(r"\.(csv|tsv)$", name, re.I) else None
    b = f"\n\n[Attached file: {name}]"
    if profile:
        b += f"\nComputed profile (exact, calculated by code over ALL rows):\n{profile}"
    if limit <= 0:
        return b + "\n(Content omitted: too much attached text in this message; only the computed profile is available.)"
    cut = len(text) > limit
    shown = f"(Showing the first {limit:,} of {len(text):,} characters.)" if cut else ""
    return b + f"\n{shown} {note}".rstrip() + f"\n```\n{text[:limit]}\n```"
