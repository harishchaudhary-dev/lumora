import time
import uuid

from . import db

FILE_WINDOW = 4          # raw images/PDFs are only re-sent for the most recent N messages
CONTEXT_MESSAGES = 30
MEDIA_WINDOW = 2         # audio/video are large, so only the latest messages keep them
FILE_BUDGET = 14_000_000 # base64 characters of raw files per request (the model API allows about 20 MB)
_COLS = "id,title,mode,pinned,updated_at AS updatedAt"


def _now() -> int:
    return int(time.time() * 1000)


def _chat(r):
    return {**r, "pinned": bool(r["pinned"])} if r else None


def create_chat(user_id: str, mode: str, title: str) -> dict:
    cid, now = str(uuid.uuid4()), _now()
    db.run("INSERT INTO chats (id,user_id,title,mode,created_at,updated_at) VALUES (?,?,?,?,?,?)", cid, user_id, title, mode, now, now)
    return {"id": cid, "title": title, "mode": mode, "updatedAt": now}


def get_chat(user_id: str, chat_id: str):
    return _chat(db.one(f"SELECT {_COLS} FROM chats WHERE id = ? AND user_id = ?", chat_id, user_id))


def list_chats(user_id: str, q: str = "") -> list[dict]:
    q = q.strip()[:100]
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        rows = db.all_(f"""SELECT {_COLS} FROM chats c WHERE user_id = ?1
            AND (title LIKE ?2 ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id AND m.content LIKE ?2 ESCAPE '\\'))
            ORDER BY pinned DESC, updated_at DESC LIMIT 100""".replace("?1", "?").replace("?2", "?"), user_id, like, like)
    else:
        rows = db.all_(f"SELECT {_COLS} FROM chats WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC LIMIT 200", user_id)
    return [_chat(r) for r in rows]


def rename_chat(user_id: str, chat_id: str, title: str) -> bool:
    return db.run("UPDATE chats SET title = ? WHERE id = ? AND user_id = ?", title, chat_id, user_id).rowcount > 0


def set_pinned(user_id: str, chat_id: str, pinned: bool) -> bool:
    return db.run("UPDATE chats SET pinned = ? WHERE id = ? AND user_id = ?", 1 if pinned else 0, chat_id, user_id).rowcount > 0


def delete_chat(user_id: str, chat_id: str) -> bool:
    return db.run("DELETE FROM chats WHERE id = ? AND user_id = ?", chat_id, user_id).rowcount > 0


def delete_all_chats(user_id: str) -> int:
    return db.run("DELETE FROM chats WHERE user_id = ?", user_id).rowcount


def set_mode(chat_id: str, mode: str) -> None:
    db.run("UPDATE chats SET mode = ? WHERE id = ?", mode, chat_id)


def drop_last_reply(chat_id: str):
    """For "regenerate": removes the last reply if there is one, then reports who spoke last."""
    last = db.one("SELECT id,role FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1", chat_id)
    if last and last["role"] == "assistant":
        db.run("DELETE FROM messages WHERE id = ?", last["id"])
    r = db.one("SELECT role FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1", chat_id)
    return r["role"] if r else None


def add_message(chat_id: str, role: str, content: str, attachments: list[dict] | None = None) -> int:
    """attachments: [{kind: 'file'|'text', name, mime, data}]"""
    now = _now()
    with db.tx() as c:
        mid = c.execute("INSERT INTO messages (chat_id,role,content,created_at) VALUES (?,?,?,?)", (chat_id, role, content, now)).lastrowid
        for a in attachments or []:
            c.execute("INSERT INTO attachments (message_id,kind,name,mime,data) VALUES (?,?,?,?,?)", (mid, a["kind"], a["name"], a["mime"], a["data"]))
        c.execute("UPDATE chats SET updated_at = ? WHERE id = ?", (now, chat_id))
    return mid


def transcript(chat_id: str) -> list[dict]:
    """Full transcript for the UI (attachment metadata only, never the bytes)."""
    msgs = db.all_("SELECT id,role,content,created_at AS createdAt FROM messages WHERE chat_id = ? ORDER BY id", chat_id)
    atts = db.all_("""SELECT a.id,a.message_id AS messageId,a.kind,a.name,a.mime FROM attachments a
        JOIN messages m ON m.id = a.message_id WHERE m.chat_id = ? ORDER BY a.id""", chat_id)
    return [{**m, "attachments": [a for a in atts if a["messageId"] == m["id"]]} for m in msgs]


def context(chat_id: str) -> list[dict]:
    """Messages in provider format: earlier text attachments stay available for follow-up questions."""
    rows = list(reversed(db.all_("SELECT id,role,content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?", chat_id, CONTEXT_MESSAGES)))
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    atts = db.all_(f"SELECT message_id,kind,name,mime,data FROM attachments WHERE message_id IN ({','.join('?' * len(ids))}) ORDER BY id", *ids)

    # decide which raw files are still sent: newest first, within the window and the size budget
    keep, used = set(), 0
    for i in range(len(rows) - 1, -1, -1):
        for a in atts:
            if a["message_id"] != rows[i]["id"] or a["kind"] != "file":
                continue
            media = a["mime"].split("/")[0] in ("audio", "video")
            if i >= len(rows) - (MEDIA_WINDOW if media else FILE_WINDOW) and used + len(a["data"]) <= FILE_BUDGET:
                keep.add(id(a)); used += len(a["data"])

    out: list[dict] = []
    for r in rows:
        mine = [a for a in atts if a["message_id"] == r["id"]]
        content = r["content"] + "".join(a["data"] for a in mine if a["kind"] == "text")
        files = [{"name": a["name"], "mime": a["mime"], "data": a["data"]} for a in mine if a["kind"] == "file" and id(a) in keep]
        dropped = [a["name"] for a in mine if a["kind"] == "file" and id(a) not in keep]
        if dropped:
            content += f"\n[Earlier attachment(s) no longer in context: {', '.join(dropped)}]"
        if not content.strip():
            content = "Please look at the attached file(s)."
        if out and out[-1]["role"] == r["role"]:        # merge turns left unanswered by an earlier error
            out[-1]["content"] += f"\n\n{content}"
            if files:
                out[-1]["files"] = [*out[-1].get("files", []), *files]
        else:
            out.append({"role": r["role"], "content": content, **({"files": files} if files else {})})
    while out and out[0]["role"] != "user":
        out.pop(0)
    return out


def get_attachment(user_id: str, att_id: int):
    return db.one("""SELECT a.kind,a.name,a.mime,a.data FROM attachments a
        JOIN messages m ON m.id = a.message_id JOIN chats c ON c.id = m.chat_id
        WHERE a.id = ? AND c.user_id = ?""", att_id, user_id)


def export_all(user_id: str) -> list[dict]:
    """Everything a user has written, for the "export my data" download (attachment bytes are not included)."""
    chats = db.all_("SELECT id,title,mode,created_at AS createdAt,updated_at AS updatedAt FROM chats WHERE user_id = ? ORDER BY created_at", user_id)
    return [{**c, "messages": [{"role": m["role"], "content": m["content"], "createdAt": m["createdAt"],
                                 "attachments": [a["name"] for a in m["attachments"]]} for m in transcript(c["id"])]} for c in chats]
