import crypto from "node:crypto";
import { db, tx } from "./db.js";

const FILE_WINDOW = 4;      // raw images/PDFs are only re-sent for the most recent N messages
const CONTEXT_MESSAGES = 30;

export function createChat(userId, mode, title) {
  const id = crypto.randomUUID(), now = Date.now();
  db.prepare("INSERT INTO chats (id,user_id,title,mode,created_at,updated_at) VALUES (?,?,?,?,?,?)")
    .run(id, userId, title, mode, now, now);
  return { id, title, mode, updatedAt: now };
}

export const getChat = (userId, id) => {
  const c = db.prepare("SELECT id,title,mode,pinned,updated_at AS updatedAt FROM chats WHERE id = ? AND user_id = ?").get(id, userId);
  return c ? { ...c, pinned: !!c.pinned } : null;
};

export function listChats(userId, q = "") {
  q = q.trim().slice(0, 100);
  const rows = q
    ? db.prepare(`SELECT id,title,mode,pinned,updated_at AS updatedAt FROM chats c WHERE user_id = ?1
        AND (title LIKE ?2 ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id AND m.content LIKE ?2 ESCAPE '\\'))
        ORDER BY pinned DESC, updated_at DESC LIMIT 100`).all(userId, `%${q.replace(/[\\%_]/g, "\\$&")}%`)
    : db.prepare("SELECT id,title,mode,pinned,updated_at AS updatedAt FROM chats WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC LIMIT 200").all(userId);
  return rows.map(r => ({ ...r, pinned: !!r.pinned }));
}

export const renameChat = (userId, id, title) =>
  db.prepare("UPDATE chats SET title = ? WHERE id = ? AND user_id = ?").run(title, id, userId).changes > 0;

export const setPinned = (userId, id, pinned) =>
  db.prepare("UPDATE chats SET pinned = ? WHERE id = ? AND user_id = ?").run(pinned ? 1 : 0, id, userId).changes > 0;

/** For "regenerate": removes the last reply if there is one, then reports who spoke last. */
export function dropLastReply(chatId) {
  const last = db.prepare("SELECT id,role FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1").get(chatId);
  if (last?.role === "assistant") db.prepare("DELETE FROM messages WHERE id = ?").run(last.id);
  return db.prepare("SELECT role FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1").get(chatId)?.role;
}

export const deleteChat = (userId, id) =>
  db.prepare("DELETE FROM chats WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;

export const setMode = (chatId, mode) => db.prepare("UPDATE chats SET mode = ? WHERE id = ?").run(mode, chatId);

/** attachments: [{ kind: 'file'|'text', name, mime, data }] */
export function addMessage(chatId, role, content, attachments = []) {
  return tx(() => {
    const now = Date.now();
    const { lastInsertRowid } = db.prepare("INSERT INTO messages (chat_id,role,content,created_at) VALUES (?,?,?,?)").run(chatId, role, content, now);
    for (const a of attachments)
      db.prepare("INSERT INTO attachments (message_id,kind,name,mime,data) VALUES (?,?,?,?,?)").run(lastInsertRowid, a.kind, a.name, a.mime, a.data);
    db.prepare("UPDATE chats SET updated_at = ? WHERE id = ?").run(now, chatId);
    return Number(lastInsertRowid);
  });
}

/** Full transcript for the UI (attachment metadata only, never the bytes). */
export function transcript(chatId) {
  const msgs = db.prepare("SELECT id,role,content,created_at AS createdAt FROM messages WHERE chat_id = ? ORDER BY id").all(chatId);
  const atts = db.prepare(`SELECT a.id,a.message_id AS messageId,a.kind,a.name,a.mime FROM attachments a
    JOIN messages m ON m.id = a.message_id WHERE m.chat_id = ? ORDER BY a.id`).all(chatId);
  return msgs.map(m => ({ ...m, attachments: atts.filter(a => a.messageId === m.id).map(a => ({ ...a })) }));
}

/** Messages in provider format: earlier text attachments stay available for follow-up questions. */
export function context(chatId) {
  const rows = db.prepare("SELECT id,role,content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?").all(chatId, CONTEXT_MESSAGES).reverse();
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const atts = db.prepare(`SELECT message_id,kind,name,mime,data FROM attachments WHERE message_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`).all(...ids);

  const out = [];
  rows.forEach((r, i) => {
    const mine = atts.filter(a => a.message_id === r.id);
    let content = r.content;
    for (const a of mine) if (a.kind === "text") content += a.data;
    const recent = i >= rows.length - FILE_WINDOW;
    const files = mine.filter(a => a.kind === "file" && recent).map(a => ({ name: a.name, mime: a.mime, data: a.data }));
    const dropped = mine.filter(a => a.kind === "file" && !recent).map(a => a.name);
    if (dropped.length) content += `\n[Earlier attachment(s) no longer in context: ${dropped.join(", ")}]`;
    if (!content.trim()) content = "Please look at the attached file(s).";

    const prev = out.at(-1);
    if (prev && prev.role === r.role) {                    // merge turns left unanswered by an earlier error
      prev.content += `\n\n${content}`;
      if (files.length) prev.files = [...(prev.files || []), ...files];
    } else out.push({ role: r.role, content, ...(files.length ? { files } : {}) });
  });
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

export function getAttachment(userId, id) {
  return db.prepare(`SELECT a.kind,a.name,a.mime,a.data FROM attachments a
    JOIN messages m ON m.id = a.message_id JOIN chats c ON c.id = m.chat_id
    WHERE a.id = ? AND c.user_id = ?`).get(id, userId);
}

export const deleteAllChats = userId => db.prepare("DELETE FROM chats WHERE user_id = ?").run(userId).changes;

/** Everything a user has written, for the "export my data" download (attachment bytes are not included). */
export function exportAll(userId) {
  return db.prepare("SELECT id,title,mode,created_at AS createdAt,updated_at AS updatedAt FROM chats WHERE user_id = ? ORDER BY created_at").all(userId)
    .map(c => ({ ...c, messages: transcript(c.id).map(m => ({ role: m.role, content: m.content, createdAt: m.createdAt, attachments: m.attachments.map(a => a.name) })) }));
}
