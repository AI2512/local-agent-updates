// task-search.js — finds words in all saved tasks: their titles, what the person
// wrote, what Qwen answered and what his tools did. Pictures and thinking are left out.

const MAX_TASKS = 40;
const AROUND = 60;

function partsOf(record) {
  const parts = [];
  const messages = record.data && Array.isArray(record.data.messages) ? record.data.messages : [];
  for (const m of messages) {
    if (!m) continue;
    if (typeof m.content === 'string') parts.push(m.content);
    else if (Array.isArray(m.content)) for (const p of m.content) if (p && p.type === 'text' && typeof p.text === 'string') parts.push(p.text);
    for (const call of Array.isArray(m.tool_calls) ? m.tool_calls : []) if (call && call.function && typeof call.function.arguments === 'string') parts.push(call.function.arguments);
  }
  return parts;
}

// records: the saved tasks, newest first. → [{ taskId, title, folderId, updatedAt, count, snippet }]
export function searchTasks(records, words) {
  const needle = String(words).trim().toLowerCase();
  if (needle.length < 2) return [];
  const found = [];
  for (const record of records) {
    let count = 0;
    let snippet = '';
    for (const text of partsOf(record)) {
      const low = text.toLowerCase();
      let at = low.indexOf(needle);
      if (at >= 0 && snippet === '') {
        const from = Math.max(0, at - AROUND);
        const to = Math.min(text.length, at + needle.length + AROUND);
        snippet = `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
      }
      for (; at >= 0; at = low.indexOf(needle, at + needle.length)) count += 1;
    }
    const inTitle = record.title.toLowerCase().includes(needle);
    if (count === 0 && !inTitle) continue;
    found.push({ taskId: record.id, title: record.title, folderId: record.folderId, updatedAt: record.updatedAt, count, snippet });
    if (found.length >= MAX_TASKS) break;
  }
  return found;
}
