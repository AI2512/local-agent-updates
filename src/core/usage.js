// usage.js — which days the app was used and how many tokens Qwen4 read and wrote.
//
// One small file, dataDir\usage.json:
//   { v: 1, days: { "2026-12-17": { read, cached, written, replies, guess? } } }
// read counts everything sent to the model, cached is the part of it the server
// still had in memory, written is thinking and answers. The numbers are the
// server's own (its "usage" after every reply). A day is in the file as soon as
// the app was open on it, also without a reply.
//
// Before this file existed nothing was counted. Once, guessPast() works those
// tokens out from the saved conversations. They are kept apart in `guess`, so the
// window can say that they are not exact.
//
// Writing waits a moment and is done once for many replies; flush() writes what is
// left when the app closes. A problem with this file never stops a task.

import fs from 'node:fs/promises';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const win = path.win32;
const SAVE_MS = 2000;
const KEYS = ['read', 'cached', 'written', 'replies'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The guess: 3 characters are a token (context.js), the rules and tools that go with
// every request, and the size at which an old conversation is shortened.
const CHARS_PER_TOKEN = 3;
const FIXED_TOKENS = 2600;
const LONGEST = 90000;

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
const empty = () => ({ read: 0, cached: 0, written: 0, replies: 0 });

// The day on the person's own calendar.
export function dayOf(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function clean(raw) {
  const days = {};
  if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return days;
  for (const [day, value] of Object.entries(raw.days)) {
    if (!DAY.test(day) || !value || typeof value !== 'object') continue;
    days[day] = empty();
    for (const key of KEYS) days[day][key] = count(value[key]);
    if (value.guess && typeof value.guess === 'object') {
      days[day].guess = empty();
      for (const key of KEYS) days[day].guess[key] = count(value.guess[key]);
    }
  }
  return days;
}

const lengthOf = (content) => (typeof content === 'string' ? content.length
  : Array.isArray(content) ? content.reduce((sum, part) => sum + (typeof part.text === 'string' ? part.text.length : 0), 0) : 0);

// What a saved conversation must have cost: every answer was one request that sent
// everything before it again.
export function guessTask(data) {
  const out = empty();
  const messages = data && Array.isArray(data.messages) ? data.messages : [];
  const ratio = data && data.context && data.context.ratio > 0.2 && data.context.ratio < 5 ? data.context.ratio : 1;
  const tokens = (chars) => (chars / CHARS_PER_TOKEN) * ratio;
  let before = FIXED_TOKENS;
  let last = 0; // what the request before this one sent: the server still has it
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const said = tokens(lengthOf(m.content) + (Array.isArray(m.tool_calls) ? JSON.stringify(m.tool_calls).length : 0));
    if (m.role === 'assistant') {
      const sent = Math.min(before, LONGEST);
      out.read += sent;
      out.cached += Math.min(last, sent);
      out.written += said + tokens(lengthOf(m.reasoning_content));
      out.replies += 1;
      last = sent;
    }
    before += said;
  }
  for (const key of KEYS) out[key] = count(out[key]);
  return out;
}

// Days in a row up to today; a day that has only begun does not break them.
export function streakOf(days, today) {
  const at = new Date(`${today}T12:00:00`);
  if (!days[today]) at.setDate(at.getDate() - 1);
  let streak = 0;
  while (days[dayOf(at)]) {
    streak += 1;
    at.setDate(at.getDate() - 1);
  }
  return streak;
}

export async function openUsage({ dataDir, now = () => new Date(), setTimer = setTimeout }) {
  const file = win.join(dataDir, 'usage.json');
  let days = {};
  let fresh = false; // no file yet: the past can be guessed
  let timer = null;
  let dirty = false;
  try {
    const text = await fs.readFile(file, 'utf8');
    try {
      days = clean(JSON.parse(text));
    } catch {
      await fs.rename(file, win.join(dataDir, 'usage.broken.json')).catch(() => {});
    }
  } catch (err) {
    fresh = Boolean(err) && err.code === 'ENOENT';
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!dirty) return;
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(tmp, JSON.stringify({ v: 1, days }));
      renameSync(tmp, file);
      dirty = false;
    } catch {
      later(); // another program holds the file: again in a moment
    }
  }

  function later() {
    dirty = true;
    if (timer !== null) return;
    timer = setTimer(() => { timer = null; flush(); }, SAVE_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function today() {
    const day = dayOf(now());
    if (!days[day]) {
      days[day] = empty();
      later();
    }
    return day;
  }

  // The usage object of one reply, as the server sends it.
  function add(usage) {
    if (!usage || typeof usage !== 'object') return;
    const entry = days[today()];
    const read = count(usage.prompt_tokens);
    entry.read += read;
    entry.cached += Math.min(read, count(usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens));
    entry.written += count(usage.completion_tokens);
    entry.replies += 1;
    later();
  }

  // tasks: [{ createdAt, updatedAt, data }]. Only when there was no file.
  function guessPast(tasks) {
    if (!fresh) return;
    fresh = false;
    for (const task of tasks) {
      for (const at of [task.createdAt, task.updatedAt]) {
        const date = new Date(at);
        if (at && !Number.isNaN(date.getTime())) days[dayOf(date)] ||= empty();
      }
      const day = dayOf(new Date(task.updatedAt));
      const guess = guessTask(task.data);
      if (!days[day] || guess.replies === 0) continue;
      days[day].guess ||= empty();
      for (const key of KEYS) days[day].guess[key] += guess[key];
    }
    later();
  }

  function summary({ last = 14 } = {}) {
    const day = today();
    const total = empty();
    const guessed = empty();
    for (const value of Object.values(days)) {
      for (const key of KEYS) {
        total[key] += value[key] + (value.guess ? value.guess[key] : 0);
        if (value.guess) guessed[key] += value.guess[key];
      }
    }
    const recent = [];
    const at = new Date(`${day}T12:00:00`);
    at.setDate(at.getDate() - last + 1);
    for (let i = 0; i < last; i++) {
      const name = dayOf(at);
      const value = days[name];
      const guess = value && value.guess ? value.guess : empty();
      recent.push({ day: name, used: Boolean(value), read: (value ? value.read : 0) + guess.read, written: (value ? value.written : 0) + guess.written, guessed: guess.replies > 0 });
      at.setDate(at.getDate() + 1);
    }
    return { since: Object.keys(days).sort()[0], daysUsed: Object.keys(days).length, streak: streakOf(days, day), total, guessed, recent };
  }

  today();
  return { add, guessPast, summary, flush };
}

// A model whose replies are counted, whoever asks it.
export function counted(model, usage) {
  return {
    ...model,
    async chat(options) {
      const result = await model.chat(options);
      try {
        usage.add(result && result.usage);
      } catch {
        // Counting never gets in the way of an answer.
      }
      return result;
    },
  };
}
