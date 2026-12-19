import json

from . import db
from .modes import MODES
from .plugins import PLUGINS

MAX = 1500


def _clean(v) -> str:
    return str(v or "").replace("\r", "").strip()[:MAX]


# Every preference, its default, and how to validate it. Unknown or invalid values fall back to the previous value.
PREF_DEFAULTS = {"theme": "system", "fontSize": "", "defaultMode": "general", "enterSend": True, "voiceLang": "",
                 "followups": True, "length": "balanced", "tone": "default", "plugins": []}
_ENUM = {"theme": ["light", "dark", "system"], "fontSize": ["14px", "", "18px"],
         "length": ["concise", "balanced", "detailed"], "tone": ["default", "friendly", "professional", "direct"]}


def _valid(key: str, v) -> bool:
    import re
    if key == "defaultMode":
        return isinstance(v, str) and v in MODES
    if key == "voiceLang":
        return isinstance(v, str) and (v == "" or re.fullmatch(r"[a-z]{2,3}-[A-Z]{2}", v) is not None)
    return isinstance(v, bool)  # enterSend, followups


def clean_prefs(inp, base=None) -> dict:
    out = {**PREF_DEFAULTS, **(base or {})}
    inp = inp if isinstance(inp, dict) else {}
    for k in PREF_DEFAULTS:
        if k not in inp:
            continue
        v = inp[k]
        if k == "plugins":
            if isinstance(v, list):
                out["plugins"] = list(dict.fromkeys(x for x in v if isinstance(x, str) and x in PLUGINS))
        elif k in _ENUM:
            if isinstance(v, str) and v in _ENUM[k]:
                out[k] = v
        elif _valid(k, v):
            out[k] = v
    return out


def get_settings(user_id: str) -> dict:
    row = db.one("SELECT settings FROM users WHERE id = ?", user_id)
    try:
        s = json.loads((row or {}).get("settings") or "{}")
        if not isinstance(s, dict):
            s = {}
    except ValueError:
        s = {}
    return {"about": _clean(s.get("about")), "style": _clean(s.get("style")), "prefs": clean_prefs(s.get("prefs"))}


def save_settings(user_id: str, inp: dict) -> dict:
    """Partial update: only the fields present in `inp` change."""
    cur = get_settings(user_id)
    nxt = {
        "about": _clean(inp["about"]) if "about" in inp else cur["about"],
        "style": _clean(inp["style"]) if "style" in inp else cur["style"],
        "prefs": dict(PREF_DEFAULTS) if inp.get("reset") is True else clean_prefs(inp.get("prefs"), cur["prefs"]),
    }
    db.run("UPDATE users SET settings = ? WHERE id = ?", json.dumps(nxt), user_id)
    return nxt


_LENGTH = {"concise": "Keep answers short and to the point: lead with the answer and skip optional sections.",
           "detailed": "Give thorough, detailed answers with reasoning, examples and edge cases."}
_TONE = {"friendly": "Use a warm, friendly, encouraging tone.", "professional": "Use a polished, professional tone.",
         "direct": "Be blunt and direct, with no pleasantries."}


def instructions_prompt(settings: dict) -> str:
    """Saved personalization as a system-prompt section (empty when nothing is set)."""
    p = settings["prefs"]
    lines = [f"About the user: {settings['about']}" if settings["about"] else "",
             f"How they want answers: {settings['style']}" if settings["style"] else "",
             _LENGTH.get(p["length"], ""), _TONE.get(p["tone"], "")]
    lines = [x for x in lines if x]
    if not lines:
        return ""
    return ("\n\nThe user saved these personal preferences. Follow them unless they conflict with the rules above "
            "or with an explicit request in the current message:\n- " + "\n- ".join(lines))
