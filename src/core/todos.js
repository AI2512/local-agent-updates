// todos.js — the person's own to-do list, kept in dataDir\todos.json.
//
// [{ id, text, done }], open ones first, the newest on top. Every change is written at
// once to a temporary file that then takes the old one's place, and changes wait for
// each other, so two quick clicks cannot lose one. A damaged file is kept as
// todos.broken.json.

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const win = path.win32;
const MAX = 200;
const TEXT_MAX = 300;

export async function openTodos({ dataDir }) {
  const file = win.join(dataDir, 'todos.json');
  let list = [];
  let line = Promise.resolve();
  try {
    const text = await fs.readFile(file, 'utf8');
    try {
      list = JSON.parse(text).filter((t) => t && typeof t.id === 'string' && typeof t.text === 'string')
        .map((t) => ({ id: t.id, text: t.text.slice(0, TEXT_MAX), done: t.done === true }));
    } catch {
      await fs.rename(file, win.join(dataDir, 'todos.broken.json')).catch(() => {});
    }
  } catch {
    // No list yet.
  }

  async function write(next) {
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(next), 'utf8');
    for (let i = 0; ; i++) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (err) {
        // The antivirus or the search indexer holds the file for a moment.
        if (i === 9) {
          await fs.rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  const sorted = () => [...list.filter((t) => !t.done), ...list.filter((t) => t.done)];

  // change() returns the new list, or a text that says why not.
  function apply(change) {
    const run = line.then(async () => {
      const next = change(list);
      if (typeof next === 'string') return { ok: false, reason: next };
      try {
        await write(next);
      } catch (err) {
        return { ok: false, reason: `The to-do list could not be saved: ${err && err.message ? err.message : err}` };
      }
      list = next;
      return { ok: true, todos: sorted() };
    });
    line = run.catch(() => {});
    return run;
  }

  return {
    list: sorted,
    add: ({ text } = {}) => apply((now) => {
      const clean = typeof text === 'string' ? text.trim().replace(/\s+/g, ' ').slice(0, TEXT_MAX) : '';
      if (clean === '') return 'The to-do is empty.';
      if (now.length >= MAX) return `The list holds ${MAX} to-dos. Clear some first.`;
      return [{ id: randomUUID(), text: clean, done: false }, ...now];
    }),
    check: ({ id, done } = {}) => apply((now) => now.map((t) => (t.id === id ? { ...t, done: done === true } : t))),
    remove: ({ id } = {}) => apply((now) => now.filter((t) => t.id !== id)),
    clearDone: () => apply((now) => now.filter((t) => !t.done)),
  };
}
