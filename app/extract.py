"""Turns office documents, spreadsheets, notebooks and archives into text the model can read.
Standard library only. Every reader has hard limits (sizes, rows, files) so a hostile or huge file cannot hurt the server."""
import csv
import io
import json
import posixpath
import re
import zipfile
from datetime import datetime, timedelta
from xml.etree import ElementTree as ET

MAX_XML = 40 * 1024 * 1024        # largest single XML part we will read
MAX_ROWS, MAX_COLS, MAX_SHEETS = 200_000, 200, 20
ZIP_MAX_ENTRIES, ZIP_MAX_TOTAL, ZIP_MAX_FILES, ZIP_MAX_TEXT = 500, 60 * 1024 * 1024, 12, 200_000
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PR = "{http://schemas.openxmlformats.org/package/2006/relationships}"

# files inside an archive that we are willing to read as text
TEXT_EXT = {"txt", "md", "svg", "csv", "tsv", "json", "js", "mjs", "jsx", "ts", "tsx", "py", "html", "htm", "css", "scss", "java", "kt", "c", "cpp", "h", "hpp",
            "cs", "go", "rs", "rb", "php", "swift", "sql", "log", "xml", "yml", "yaml", "sh", "bat", "ps1", "toml", "ini", "cfg", "env", "gradle", "tex", "r", "lua", "dart"}


class ExtractError(Exception):
    """A problem with the file itself, written so it can be shown to the user."""


def _safe_xml(data: bytes) -> bytes:
    if b"<!DOCTYPE" in data[:4096].upper() or b"<!ENTITY" in data[:65536].upper():
        raise ExtractError("It contains unsafe XML and was not opened.")
    return data


def _open_zip(raw: bytes, label: str) -> zipfile.ZipFile:
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise ExtractError(f"It isn't a valid {label} file (it may be corrupted or password-protected).")
    if len(z.infolist()) > 5000 or sum(i.file_size for i in z.infolist()) > 400 * 1024 * 1024:
        raise ExtractError("It is too large when unpacked.")
    return z


def _read(z: zipfile.ZipFile, name: str, required: bool = True):
    try:
        info = z.getinfo(name)
    except KeyError:
        if required:
            raise ExtractError(f"It is missing '{name}', so it doesn't look like a valid file.")
        return None
    if info.file_size > MAX_XML:
        raise ExtractError("One of its parts is too large to read.")
    return _safe_xml(z.read(info))


def _tree(data: bytes) -> ET.Element:
    try:
        return ET.fromstring(data)
    except ET.ParseError:
        raise ExtractError("Its content could not be parsed.")


# ------------------------------------------------------------------ Word
def docx(raw: bytes) -> list[dict]:
    z = _open_zip(raw, ".docx")
    root = _tree(_read(z, "word/document.xml"))
    body = root.find(f"{W}body")
    out: list[str] = []

    def para_text(p) -> str:
        parts = []
        for el in p.iter():
            if el.tag == f"{W}t" and el.text:
                parts.append(el.text)
            elif el.tag == f"{W}tab":
                parts.append("\t")
            elif el.tag in (f"{W}br", f"{W}cr"):
                parts.append("\n")
        return "".join(parts)

    def para(p) -> str:
        t = para_text(p).strip()
        if not t:
            return ""
        ps = p.find(f"{W}pPr/{W}pStyle")
        style = ps.get(f"{W}val", "") if ps is not None else ""
        m = re.match(r"(?i)heading\s*([1-6])", style)
        if style.lower() == "title":
            return f"# {t}"
        if m:
            return f"{'#' * int(m.group(1))} {t}"
        if p.find(f"{W}pPr/{W}numPr") is not None:
            return f"- {t}"
        return t

    def table(tbl) -> str:
        rows = []
        for tr in tbl.findall(f"{W}tr"):
            cells = [" ".join(para_text(p).strip() for p in tc.iter(f"{W}p")).strip().replace("|", "\\|") for tc in tr.findall(f"{W}tc")]
            rows.append("| " + " | ".join(cells) + " |")
        if len(rows) > 1:
            rows.insert(1, "|" + " --- |" * (rows[0].count("|") - 1))
        return "\n".join(rows)

    for child in (body if body is not None else []):
        if child.tag == f"{W}p":
            t = para(child)
            if t:
                out.append(t)
        elif child.tag == f"{W}tbl":
            out.append(table(child))
    for part, label in (("word/footnotes.xml", "Footnotes"), ("word/comments.xml", "Comments")):
        data = _read(z, part, required=False)
        if data:
            notes = [para_text(p).strip() for p in _tree(data).iter(f"{W}p")]
            notes = [n for n in notes if n]
            if notes:
                out.append(f"\n{label}:\n" + "\n".join(f"- {n}" for n in notes))
    text = "\n\n".join(out).strip()
    return [{"name": "document", "text": text or "(The document has no readable text.)"}]


# ------------------------------------------------------------------ PowerPoint
def pptx(raw: bytes) -> list[dict]:
    z = _open_zip(raw, ".pptx")
    num = lambda n: int(re.search(r"(\d+)\.xml$", n).group(1))  # noqa: E731
    slides = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)), key=num)
    if not slides:
        raise ExtractError("It has no slides.")
    notes = {num(n): n for n in z.namelist() if re.fullmatch(r"ppt/notesSlides/notesSlide\d+\.xml", n)}

    def texts(xml: bytes) -> list[str]:
        return [t for t in ("".join(x.text or "" for x in p.iter(f"{A}t")).strip() for p in _tree(xml).iter(f"{A}p")) if t]

    out = []
    for n in slides[:300]:
        i = num(n)
        body = "\n".join(f"- {t}" for t in texts(_read(z, n)))
        note = "\n".join(texts(_read(z, notes[i]))) if i in notes else ""
        out.append(f"## Slide {i}\n{body or '(no text)'}" + (f"\n\nSpeaker notes: {note}" if note.strip() else ""))
    return [{"name": "presentation", "text": "\n\n".join(out)}]


# ------------------------------------------------------------------ Excel
def _col(ref: str) -> int:
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def _date_styles(z) -> set[int]:
    """Indexes of cell styles whose number format is a date/time, so serial numbers can be shown as dates."""
    data = _read(z, "xl/styles.xml", required=False)
    if not data:
        return set()
    root = _tree(data)
    custom = {int(n.get("numFmtId")): n.get("formatCode", "") for n in root.iter(f"{S}numFmt")}
    builtin = set(range(14, 23)) | set(range(45, 48))
    out = set()
    xfs = root.find(f"{S}cellXfs")
    for i, xf in enumerate(list(xfs) if xfs is not None else []):
        fid = int(xf.get("numFmtId", 0))
        code = re.sub(r'"[^"]*"|\[[^\]]*\]|\\.', "", custom.get(fid, ""))
        if fid in builtin or (fid in custom and re.search(r"[dmyhs]", code, re.I) and not re.search(r"[#0]", code)):
            out.add(i)
    return out


def _serial(v: float) -> str:
    d = datetime(1899, 12, 30) + timedelta(days=v)
    return d.strftime("%Y-%m-%d") if float(v).is_integer() else d.strftime("%Y-%m-%d %H:%M:%S")


def xlsx(raw: bytes) -> list[dict]:
    z = _open_zip(raw, ".xlsx")
    wb = _tree(_read(z, "xl/workbook.xml"))
    rels = {r.get("Id"): r.get("Target") for r in _tree(_read(z, "xl/_rels/workbook.xml.rels")).iter(f"{PR}Relationship")}
    shared: list[str] = []
    sst = _read(z, "xl/sharedStrings.xml", required=False)
    if sst:
        for si in _tree(sst).iter(f"{S}si"):
            shared.append("".join(t.text or "" for t in si.iter(f"{S}t")))
    dates = _date_styles(z)

    out = []
    for sheet in list(wb.iter(f"{S}sheet"))[:MAX_SHEETS]:
        target = rels.get(sheet.get(f"{R}id"), "")
        path = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("xl", target))
        data = _read(z, path, required=False)
        if data is None:
            continue
        rows, truncated = [], False
        for row in _tree(data).iter(f"{S}row"):
            if len(rows) >= MAX_ROWS:
                truncated = True
                break
            cells: dict[int, str] = {}
            for c in row.findall(f"{S}c"):
                ref = c.get("r")
                if not ref:
                    continue
                ci = _col(ref)
                if ci >= MAX_COLS:
                    continue
                t, v = c.get("t"), c.find(f"{S}v")
                val = ""
                if t == "inlineStr":
                    val = "".join(x.text or "" for x in c.iter(f"{S}t"))
                elif v is not None and v.text is not None:
                    if t == "s":
                        i = int(v.text)
                        val = shared[i] if i < len(shared) else ""
                    elif t == "b":
                        val = "TRUE" if v.text == "1" else "FALSE"
                    elif t in ("str", "e"):
                        val = v.text
                    else:
                        val = v.text
                        if int(c.get("s", 0)) in dates:
                            try:
                                val = _serial(float(val))
                            except ValueError:
                                pass
                cells[ci] = val
            if cells:
                rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
        if not rows:
            continue
        buf = io.StringIO()
        csv.writer(buf, lineterminator="\n").writerows(rows)
        name = re.sub(r"[\\/:*?\"<>|]", "_", sheet.get("name", "Sheet"))
        out.append({"name": f"{name}.csv", "text": buf.getvalue(), "note": "(rows were cut at 200,000)" if truncated else ""})
    if not out:
        raise ExtractError("It has no readable data.")
    return out


# ------------------------------------------------------------------ notebooks, rich text, OpenDocument
def ipynb(raw: bytes) -> list[dict]:
    try:
        nb = json.loads(raw.decode("utf-8"))
        cells = nb["cells"]
    except Exception:
        raise ExtractError("It isn't a valid Jupyter notebook.")
    lang = (nb.get("metadata", {}).get("language_info", {}) or {}).get("name", "python")
    out = []
    for i, c in enumerate(cells[:500], 1):
        src = "".join(c.get("source", [])) if isinstance(c.get("source"), list) else str(c.get("source", ""))
        if c.get("cell_type") == "markdown":
            out.append(src)
        elif c.get("cell_type") == "code":
            block = f"```{lang}\n{src}\n```"
            for o in c.get("outputs", [])[:5]:
                txt = o.get("text") or (o.get("data", {}) or {}).get("text/plain") or o.get("evalue") or ""
                txt = "".join(txt) if isinstance(txt, list) else str(txt)
                if txt.strip():
                    block += f"\n\nOutput of cell {i}:\n```\n{txt[:2000]}\n```"
                elif "image/png" in (o.get("data", {}) or {}):
                    block += f"\n\n(Cell {i} produced an image output.)"
            out.append(block)
    return [{"name": "notebook", "text": "\n\n".join(out) or "(The notebook is empty.)"}]


def rtf(raw: bytes) -> list[dict]:
    s = raw.decode("latin-1")
    s = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes.fromhex(m.group(1)).decode("cp1252", "replace"), s)
    s = re.sub(r"\\(par|line)\b ?", "\n", s)
    s = re.sub(r"\{\\\*[^{}]*\}|\\[a-zA-Z]+-?\d* ?|[{}]|\\", "", s)
    return [{"name": "document", "text": re.sub(r"\n{3,}", "\n\n", s).strip() or "(No readable text.)"}]


def odf(raw: bytes) -> list[dict]:
    z = _open_zip(raw, "OpenDocument")
    root = _tree(_read(z, "content.xml"))
    ns = {"text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0", "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0"}
    t = lambda tag: "{%s}%s" % (ns["text"], tag)  # noqa: E731
    tb = lambda tag: "{%s}%s" % (ns["table"], tag)  # noqa: E731
    out = []
    for table in root.iter(tb("table")):
        rows = ["\t".join("".join(c.itertext()).strip() for c in r.iter(tb("table-cell"))) for r in table.iter(tb("table-row"))]
        out.append(f"## {table.get(tb('name'), 'Sheet')}\n" + "\n".join(r for r in rows if r.strip()))
    if not out:
        for el in root.iter():
            if el.tag in (t("p"), t("h")):
                s = "".join(el.itertext()).strip()
                if s:
                    out.append(("# " if el.tag == t("h") else "") + s)
    return [{"name": "document", "text": "\n\n".join(out) or "(No readable text.)"}]


# ------------------------------------------------------------------ archives
def archive(raw: bytes) -> list[dict]:
    z = zipfile.ZipFile(io.BytesIO(raw)) if zipfile.is_zipfile(io.BytesIO(raw)) else None
    if z is None:
        raise ExtractError("It isn't a valid .zip archive.")
    infos = [i for i in z.infolist() if not i.is_dir()]
    if len(infos) > ZIP_MAX_ENTRIES:
        raise ExtractError(f"It has too many files ({len(infos)}; max {ZIP_MAX_ENTRIES}).")
    if sum(i.file_size for i in infos) > ZIP_MAX_TOTAL:
        raise ExtractError("It is too large when unpacked.")
    listing = [f"- {i.filename} ({i.file_size:,} bytes)" for i in infos[:200]]
    if len(infos) > 200:
        listing.append(f"- … and {len(infos) - 200} more")
    out = [{"name": "contents.txt", "text": f"{len(infos)} files:\n" + "\n".join(listing)}]
    budget = ZIP_MAX_TEXT
    for i in infos:
        if len(out) > ZIP_MAX_FILES or budget <= 0:
            break
        ext = i.filename.rsplit(".", 1)[-1].lower() if "." in i.filename else ""
        if ext not in TEXT_EXT or i.file_size > 2_000_000 or i.flag_bits & 0x1 or ".." in i.filename.split("/") or i.filename.startswith("/"):
            continue
        try:
            text = z.read(i).decode("utf-8")
        except (UnicodeDecodeError, RuntimeError):
            continue
        budget -= len(text)
        out.append({"name": i.filename.rsplit("/", 1)[-1] if ext in ("csv", "tsv") else i.filename, "text": text})
    return out


READERS = {"docx": docx, "pptx": pptx, "xlsx": xlsx, "ipynb": ipynb, "rtf": rtf, "odt": odf, "ods": odf, "odp": odf, "zip": archive}
