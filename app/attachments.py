import re

from .analyze import profile_csv

MAX_FILES, MAX_B64, MAX_TEXT, MAX_TEXT_IN = 4, 5_600_000, 60_000, 4_200_000
FILE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"}
_B64 = re.compile(r"^[A-Za-z0-9+/]*={0,2}$")


def parse_attachments(body: dict):
    """Returns {"files": [...], "texts": [...]} or None when an attachment is unsupported/oversized."""
    raw_files = body.get("files") if isinstance(body.get("files"), list) else []
    files = []
    for f in raw_files[:MAX_FILES]:
        if (not isinstance(f, dict) or f.get("mime") not in FILE_TYPES or not isinstance(f.get("data"), str)
                or len(f["data"]) > MAX_B64 or not _B64.match(f["data"])):
            return None
        files.append({"name": str(f.get("name") or "file")[:100], "mime": f["mime"], "data": f["data"]})
    raw_texts = body.get("texts") if isinstance(body.get("texts"), list) else []
    texts = [{"name": str((t or {}).get("name") or "file")[:100], "text": str((t or {}).get("text") or "")[:MAX_TEXT_IN]}
             for t in raw_texts[:MAX_FILES] if isinstance(t, dict)]
    return {"files": files, "texts": texts}


def text_block(name: str, text: str) -> str:
    """Text files become one prepared block (with an exact computed profile for CSV/TSV) that is stored once
    and reused on follow-up questions."""
    profile = profile_csv(name, text) if re.search(r"\.(csv|tsv)$", name, re.I) else None
    cut = len(text) > MAX_TEXT
    b = f"\n\n[Attached file: {name}]"
    if profile:
        b += f"\nComputed profile (exact, calculated by code over ALL rows):\n{profile}"
    note = f"(Showing the first {MAX_TEXT:,} of {len(text):,} characters.)" if cut else ""
    b += f"\n{note}\n```\n{text[:MAX_TEXT]}\n```"
    return b
