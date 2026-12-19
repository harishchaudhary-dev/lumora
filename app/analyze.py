"""Exact, code-computed profiling of CSV/TSV data, so the model reasons over real numbers
instead of doing arithmetic on raw text."""
import math
import re

MAX_ROWS, MAX_COLS = 200_000, 40
_NUM = re.compile(r"^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$", re.I)


def _delimiter(line: str) -> str:
    best, n = ",", 0
    for d in (",", ";", "\t", "|"):
        c = line.count(d)
        if c > n:
            n, best = c, d
    return best


def _parse(text: str, delim: str) -> list[list[str]]:
    rows, row, cell, q, i, n = [], [], [], False, 0, len(text)
    while i < n and len(rows) <= MAX_ROWS:
        c = text[i]
        if q:
            if c == '"':
                if i + 1 < n and text[i + 1] == '"':
                    cell.append('"'); i += 1
                else:
                    q = False
            else:
                cell.append(c)
        elif c == '"':
            q = True
        elif c == delim:
            row.append("".join(cell)); cell = []
        elif c in "\r\n":
            if c == "\r" and i + 1 < n and text[i + 1] == "\n":
                i += 1
            row.append("".join(cell)); rows.append(row); row, cell = [], []
        else:
            cell.append(c)
        i += 1
    if cell or row:
        row.append("".join(cell)); rows.append(row)
    return rows


def _num(s: str):
    t = s.strip()
    t = re.sub(r"^[$€£₹]", "", t)
    t = re.sub(r"%$", "", t)
    t = re.sub(r",(?=\d{3}\b)", "", t)
    return float(t) if t != "" and _NUM.match(t) else None


def _fmt(x: float) -> str:
    if x == int(x) and abs(x) < 1e15:
        return str(int(x))
    s = repr(float(f"{x:.10g}"))
    return s[:-2] if s.endswith(".0") else s


def profile_csv(name: str, text: str):
    m = re.search(r"\r?\n", text)
    delim = _delimiter(text[: m.start()] if m else text)
    rows = _parse(text, delim)
    if len(rows) < 3 or len(rows[0]) < 2:
        return None

    header = [(h.strip() or f"col{i + 1}")[:60] for i, h in enumerate(rows[0])]
    data = [r for r in rows[1:] if any(c.strip() != "" for c in r)]
    suffix = " (profile covers the first 200,000 rows)" if len(rows) > MAX_ROWS else ""
    out = [f'Dataset "{name}": {len(data)} rows × {len(header)} columns{suffix}.']

    cat_cols, num_cols = [], []
    for ci, h in enumerate(header[:MAX_COLS]):
        vals = [(r[ci] if ci < len(r) else "").strip() for r in data]
        filled = [v for v in vals if v != ""]
        missing = len(vals) - len(filled)
        nums = [_num(v) for v in filled]
        good = [x for x in nums if x is not None]
        is_num = bool(filled) and len(good) / len(filled) >= 0.8
        line = f"- {h}: "
        if is_num:
            v = sorted(good)
            total = math.fsum(v); mean = total / len(v)
            med = v[(len(v) - 1) // 2] if len(v) % 2 else (v[len(v) // 2 - 1] + v[len(v) // 2]) / 2
            sd = math.sqrt(math.fsum((x - mean) ** 2 for x in v) / len(v))
            num_cols.append(ci)
            line += f"numeric; count {len(v)}, min {_fmt(v[0])}, max {_fmt(v[-1])}, mean {_fmt(mean)}, median {_fmt(med)}, std {_fmt(sd)}, sum {_fmt(total)}"
        else:
            freq: dict[str, int] = {}
            for x in filled:
                freq[x] = freq.get(x, 0) + 1
            top = [f'"{k[:40]}" ×{c}' for k, c in sorted(freq.items(), key=lambda kv: -kv[1])[:5]]
            if 2 <= len(freq) <= 12 and len(filled) >= len(vals) * 0.9:
                cat_cols.append(ci)
            line += f"text; {len(freq)} unique; top: {', '.join(top) or 'n/a'}"
        out.append(line + (f"; {missing} missing" if missing else ""))
    if len(header) > MAX_COLS:
        out.append(f"({len(header) - MAX_COLS} more columns not profiled)")

    # Exact group-by totals (e.g. revenue by region), the questions models most often get wrong from raw rows.
    for ci in cat_cols[:3]:
        for ni in num_cols[:3]:
            g: dict[str, list] = {}
            for r in data:
                k = (r[ci] if ci < len(r) else "").strip()
                v = _num(r[ni] if ni < len(r) else "")
                if k == "" or v is None:
                    continue
                e = g.setdefault(k, [0, 0.0]); e[0] += 1; e[1] += v
            parts = [f"{k[:30]}: sum {_fmt(e[1])}, mean {_fmt(e[1] / e[0])}, n {e[0]}"
                     for k, e in sorted(g.items(), key=lambda kv: -kv[1][1])]
            out.append(f"Totals of {header[ni]} by {header[ci]} (highest first): {' | '.join(parts)}")

    dupes = len(data) - len({"\x01".join(r) for r in data})
    if dupes:
        out.append(f"Duplicate rows: {dupes}.")
    return "\n".join(out)
