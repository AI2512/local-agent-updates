// context-fit.js — the pure helpers context.js shortens a conversation with.
//
// Everything here is a function over plain message arrays: the estimate, the
// three shortening steps, the call/result closure rules and the shrinking of
// the summary request. createContext in context.js owns the state (the ratio,
// the saved summary) and the order of the steps.

import { isPictureMessage } from './tool-pictures.js';

export const CHARS_PER_TOKEN = 3;
export const KEEP = 6;
export const SHORTEN_AT = 0.7;
export const FIRST_LINE_MAX = 200;
export const ARGS_PREVIEW_MAX = 300;
export const REMOVED_NOTE = 'Removed to save memory. Run the tool again if you need it.';
// A picture in a message counts as this many tokens, whatever its size.
export const IMAGE_TOKENS = 1500;
export const NOTES_REMINDER = 'Keep working notes with save_notes: they are shown here when the conversation is shortened.';

// One content part of a message: an image counts as IMAGE_TOKENS tokens, a
// text part as its characters, anything else as its JSON.
function partLength(part) {
  if (part && typeof part === 'object' && part.type === 'image_url') return IMAGE_TOKENS * CHARS_PER_TOKEN;
  if (part && typeof part === 'object' && typeof part.text === 'string') return part.text.length;
  return JSON.stringify(part).length;
}

export function contentLength(m) {
  let len = 4; // a small per-message overhead
  if (typeof m.content === 'string') len += m.content.length;
  else if (Array.isArray(m.content)) {
    for (const part of m.content) len += partLength(part);
  } else if (m.content !== undefined && m.content !== null) len += JSON.stringify(m.content).length;
  if (Array.isArray(m.tool_calls)) len += JSON.stringify(m.tool_calls).length;
  // The thinking of the current turn is sent back with the conversation and
  // counts in the server's prompt_tokens, so it counts in the estimate too.
  if (typeof m.reasoning_content === 'string') len += m.reasoning_content.length;
  return len;
}

// The summary message. The notes the agent saved with save_notes end it, so
// they survive the shortening; without notes the message reminds the model to
// keep them.
export function summaryMessage(text, notes) {
  let content = `[Summary of the earlier conversation]\n${text}`;
  if (typeof notes === 'string' && notes.trim() !== '') {
    content += `\n\nYour notes:\n${notes}`;
  } else {
    content += `\n\n${NOTES_REMINDER}`;
  }
  return { role: 'user', content };
}

// A tool result as its first line plus the note. A result that is already
// shorter stays as it is, and so does any other message.
function shortened(m) {
  if (m.role !== 'tool') return m;
  const text = typeof m.content === 'string' ? m.content : '';
  const firstLine = text.split('\n')[0].slice(0, FIRST_LINE_MAX);
  const replaced = `${firstLine}\n${REMOVED_NOTE}`;
  return replaced.length >= text.length ? m : { ...m, content: replaced };
}

export function withoutReasoning(m) {
  if (m.role !== 'assistant' || m.reasoning_content === undefined) return m;
  const copy = { ...m };
  delete copy.reasoning_content;
  return copy;
}

// The model only needs the thinking of the current turn: it stays on assistant
// messages after the latest message of the person and leaves the older ones.
// The pictures of a tool come in a user message too, but they are no new turn:
// if they counted, every screenshot would change the conversation from its start
// and the model would read all of it again.
export function stripOldReasoning(messages) {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m && m.role === 'user' && !isPictureMessage(m)) lastUser = i; });
  return messages.map((m, i) => (i < lastUser ? withoutReasoning(m) : m));
}

// A run that was cut off — a crash, a power loss — can leave a tool call without
// its result, and the server refuses such a conversation. Each gets one here.
export function closeOpenCalls(messages) {
  const answered = new Set(messages.filter((m) => m && m.role === 'tool').map((m) => m.tool_call_id));
  const out = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    out.push(m);
    if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
    const open = m.tool_calls.filter((c) => c && !answered.has(c.id));
    if (open.length === 0) continue;
    while (i + 1 < messages.length && messages[i + 1] && messages[i + 1].role === 'tool') out.push(messages[++i]);
    for (const c of open) out.push({ role: 'tool', tool_call_id: c.id, content: 'This call was interrupted and has no result. Check what it did before you run it again.' });
  }
  return out;
}

// Step 1: tool results older than the last KEEP tool results are shortened, and
// the thinking before them goes.
export function step1(messages) {
  return shortenThrough(messages, cutPoint(messages)) || messages;
}

// The call id of the newest tool result step 1 shortens, or null when it
// shortens none. context.js keeps it as the place the shortening has reached.
export function cutPoint(messages) {
  const ids = messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
  return ids.length > KEEP ? ids[ids.length - KEEP - 1] : null;
}

// Step 1 up to a place it reached before: the results up to that call id are
// shortened and every later one stays whole, so the text the model has already
// read does not change. Null when that result is not in these messages.
export function shortenThrough(messages, lastId) {
  if (lastId === null) return null;
  const end = messages.findIndex((m) => m.role === 'tool' && m.tool_call_id === lastId);
  if (end === -1) return null;
  return messages.map((m, i) => (i <= end ? withoutReasoning(shortened(m)) : m));
}

// callId -> { call: index of the assistant message, results: [indices] }
export function callMap(messages) {
  const map = new Map();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const c of m.tool_calls) {
        if (c && typeof c.id === 'string') {
          if (!map.has(c.id)) map.set(c.id, { call: i, results: [] });
        }
      }
    }
  }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'tool' && map.has(m.tool_call_id)) map.get(m.tool_call_id).results.push(i);
  }
  return map;
}

// Index of the newest assistant message with an update_plan call, or -1.
export function latestPlan(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)
      && m.tool_calls.some((c) => c && c.function && c.function.name === 'update_plan')) {
      return i;
    }
  }
  return -1;
}

// A message of the person, not the pictures a tool returned.
export function isPerson(m) {
  return m.role === 'user' && !isPictureMessage(m);
}

// The messages that stay word for word around a summary split at `split`:
// the person's messages and the current plan before the split, everything
// from the split on, and the closure of calls and results, so no call is ever
// separated from its results.
export function keptAround(messages, split) {
  const n = messages.length;
  const map = callMap(messages);
  const keep = new Set();
  for (let i = 0; i < split; i++) {
    if (isPerson(messages[i])) keep.add(i);
  }
  const plan = latestPlan(messages);
  if (plan >= 0 && plan < split) {
    keep.add(plan);
    for (const c of messages[plan].tool_calls) {
      const entry = map.get(c && c.id);
      if (entry) for (const r of entry.results) if (r < split) keep.add(r);
    }
  }
  for (let i = split; i < n; i++) keep.add(i);
  let changed = true;
  while (changed) {
    changed = false;
    for (const i of [...keep]) {
      const m = messages[i];
      if (m.role === 'tool') {
        const entry = map.get(m.tool_call_id);
        if (entry) {
          if (!keep.has(entry.call)) { keep.add(entry.call); changed = true; }
          for (const r of entry.results) if (!keep.has(r)) { keep.add(r); changed = true; }
        }
      } else if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
        for (const c of m.tool_calls) {
          const entry = map.get(c && c.id);
          if (entry) for (const r of entry.results) if (!keep.has(r)) { keep.add(r); changed = true; }
        }
      }
    }
  }
  return keep;
}

export function buildSummarized(messages, split, text, notes) {
  const keep = keptAround(messages, split);
  // The summary comes first, then the person's messages from before the
  // split, then everything kept from the split on. Later user messages keep
  // their place.
  const out = [summaryMessage(text, notes)];
  for (let i = 0; i < split; i++) {
    if (isPerson(messages[i])) out.push(messages[i]);
  }
  for (let i = 0; i < messages.length; i++) {
    if (!keep.has(i)) continue;
    if (i < split && isPerson(messages[i])) continue; // already placed above
    out.push(messages[i]);
  }
  return out;
}

// Step 3: cut the largest remaining tool result until the estimate fits.
export function truncateLargest(messages, budget, estimate) {
  const out = messages.map((m) => ({ ...m }));
  let excess = estimate(out) - budget;
  let guard = 0;
  while (excess > 0 && guard++ < 100) {
    let idx = -1;
    let max = 0;
    for (let i = 0; i < out.length; i++) {
      if (out[i].role === 'tool' && contentLength(out[i]) > max) {
        max = contentLength(out[i]);
        idx = i;
      }
    }
    if (idx === -1) break;
    const content = typeof out[idx].content === 'string' ? out[idx].content : '';
    const keepChars = Math.max(0, content.length - Math.ceil(excess * CHARS_PER_TOKEN) - 60);
    const cut = content.length - keepChars;
    if (cut <= 0) break;
    out[idx] = { ...out[idx], content: `${content.slice(0, keepChars)}\n[... ${cut} characters cut to save memory.]` };
    excess = estimate(out) - budget;
  }
  return out;
}

// A copy of an assistant message with its text cut and its tool-call
// arguments replaced by a short preview. The older part of a conversation can
// be large because of assistant messages alone — long text, or edit_file and
// write_file calls that carry whole files — so the summary request shrinks
// them too. The preview is a JSON object, because the server answers HTTP 500
// on any tool call whose arguments are not a JSON object. Returns null when
// nothing could be cut.
function shrinkAssistant(m, excessChars) {
  const copy = { ...m };
  let changed = false;
  if (typeof copy.content === 'string' && copy.content !== '') {
    const keep = Math.max(0, copy.content.length - excessChars - 30);
    if (keep < copy.content.length) {
      copy.content = keep === 0
        ? '[... text cut to save memory.]'
        : `${copy.content.slice(0, keep)}\n[... ${copy.content.length - keep} characters cut to save memory.]`;
      changed = true;
    }
  }
  if (Array.isArray(copy.tool_calls)) {
    const calls = copy.tool_calls.map((c) => {
      if (!c || !c.function || typeof c.function.arguments !== 'string'
        || c.function.arguments.length <= ARGS_PREVIEW_MAX) return c;
      const preview = c.function.arguments.slice(0, ARGS_PREVIEW_MAX);
      return { ...c, function: { ...c.function, arguments: JSON.stringify({ _cut: preview }) } };
    });
    if (calls.some((c, i) => c !== copy.tool_calls[i])) {
      copy.tool_calls = calls;
      changed = true;
    }
  }
  return changed ? copy : null;
}

// Cut messages until the estimate fits: the largest tool result or assistant
// message first, each time by the whole excess. Assistant text is cut and
// long tool-call arguments become a JSON preview.
export function shrinkToFit(messages, budget, estimate) {
  const out = messages.map((m) => ({ ...m }));
  let guard = 0;
  while (estimate(out) > budget && guard++ < 300) {
    const excessChars = Math.ceil((estimate(out) - budget) * CHARS_PER_TOKEN);
    let idx = -1;
    let max = 0;
    for (let i = 0; i < out.length; i++) {
      const m = out[i];
      let len = 0;
      if (m.role === 'tool' && typeof m.content === 'string') len = m.content.length;
      else if (m.role === 'assistant') len = contentLength(m);
      if (len > max) { max = len; idx = i; }
    }
    if (idx === -1) break;
    const m = out[idx];
    if (m.role === 'tool') {
      const content = m.content;
      const keepChars = Math.max(0, content.length - excessChars - 60);
      out[idx] = { ...m, content: `${content.slice(0, keepChars)}\n[... ${content.length - keepChars} characters cut to save memory.]` };
    } else {
      const shrunk = shrinkAssistant(m, excessChars);
      if (!shrunk) break;
      out[idx] = shrunk;
    }
  }
  return out;
}

// Drop the oldest call/result pairs until it fits. The person's messages stay;
// a dropped call drops all of its results with it.
export function dropOldestPairs(messages, budget, estimate) {
  let out = messages.slice();
  while (estimate(out) > budget) {
    let idx = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i].role === 'assistant' && Array.isArray(out[i].tool_calls)) { idx = i; break; }
    }
    if (idx === -1) break;
    const ids = new Set(out[idx].tool_calls.map((c) => c && c.id));
    let end = idx + 1;
    while (end < out.length && out[end].role === 'tool' && ids.has(out[end].tool_call_id)) end++;
    out = [...out.slice(0, idx), ...out.slice(end)];
  }
  return out;
}