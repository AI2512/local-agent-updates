// queue.js — the line of tasks that wait for Qwen4, who does one at a time.
//
// A message sent while another task runs gets in line and starts by itself when
// that task is done, has used its steps or ended with an error. After Stop the
// line waits: the person stopped for a reason, and "Start next" goes on. It also
// waits while a task that lost the model is about to go on by itself, and until
// the model answers.
//
// The line is saved in queue.json, so it is still there after a restart, but then
// it does not start by itself.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;
const SOON_MS = 1200;
const MODEL_MS = 5000;

export async function createQueue({ dataDir, start, isBusy, isReady, emit, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const file = win.join(dataDir, 'queue.json');
  let line = []; // { taskId, text, options, more: [{ text, images }] }
  let paused = false;
  let timer = null;
  let starting = false;

  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Array.isArray(saved)) line = saved.filter((e) => e && typeof e.taskId === 'string' && typeof e.text === 'string').map((e) => ({ options: {}, more: [], ...e }));
    paused = line.length > 0;
  } catch {
    // Nobody waits.
  }

  async function changed() {
    emit({ type: 'state' });
    try {
      await fs.writeFile(`${file}.new`, JSON.stringify(line));
      await fs.rename(`${file}.new`, file);
    } catch {
      // The line still works; only a restart would forget it.
    }
  }

  const find = (taskId) => line.find((e) => e.taskId === taskId);

  function soon(ms = SOON_MS) {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(next, ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  async function next() {
    timer = null;
    if (paused || starting || line.length === 0 || isBusy()) return;
    starting = true;
    try {
      if (!(await isReady())) {
        soon(MODEL_MS);
        return;
      }
      if (paused || line.length === 0 || isBusy()) return;
      const entry = line.shift();
      await changed();
      const result = await start(entry);
      // A task that cannot start (its folder is gone) must not stop the others.
      if (!result.ok) soon();
    } finally {
      starting = false;
    }
  }

  return {
    // The place in line, from 1. A second message for the same task joins the first.
    async add(taskId, text, options = {}) {
      const entry = find(taskId);
      if (entry) entry.more.push({ text, images: options.images || [] });
      else line.push({ taskId, text, options, more: [] });
      await changed();
      if (!isBusy() && !paused) soon();
      return line.findIndex((e) => e.taskId === taskId) + 1;
    },
    async remove(taskId) {
      const entry = find(taskId);
      if (!entry) return null;
      line = line.filter((e) => e !== entry);
      await changed();
      return entry;
    },
    async toFront(taskId) {
      const entry = find(taskId);
      if (!entry) return false;
      line = [entry, ...line.filter((e) => e !== entry)];
      await changed();
      return true;
    },
    async go() {
      paused = false;
      emit({ type: 'state' });
      await next();
    },
    onEvent(event) {
      if (!event) return;
      if (event.type === 'task-start') paused = false;
      else if (event.type === 'task-end') {
        if (event.reason === 'stopped') paused = line.length > 0;
        else soon();
      } else if (event.type === 'auto-continue' && event.state === 'gave-up') soon();
      else if (event.type === 'auto-continue' && event.state === 'cancelled') paused = line.length > 0;
    },
    get: (taskId) => find(taskId) || null,
    list: () => line.map((e) => e.taskId),
    isPaused: () => paused,
  };
}
