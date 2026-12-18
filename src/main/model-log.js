// model-log.js — how the last start of the model went, from the logs Start
// Qwen4.bat writes next to itself: logs\qwen4-run0.log is the first run,
// qwen4-run1.log the first restart after a crash, and so on. The window shows
// the reason when Qwen4 does not start, instead of only "isn't running".
//
// Only the end of the newest log is read. The server's log holds sizes, times
// and errors, never the conversation.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;
const TAIL_BYTES = 16 * 1024;
const FRESH_MS = 15 * 60 * 1000; // an older failure says nothing about now
const RETRY_MS = 45 * 1000; // the starter waits 30 seconds before it tries again
const LAST_TRY = 10;

async function tailOf(file, size) {
  const handle = await fs.open(file, 'r');
  try {
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

// The reason in words, or null when the end of the log shows no error.
export function failureIn(tail) {
  const lines = tail.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  const end = lines.slice(-12);
  if (end.some((l) => /out of memory|failed to allocate|unable to allocate/i.test(l))) {
    return 'The graphics card or the RAM ran out of memory. Close games and other heavy programs.';
  }
  if (end.some((l) => /address already in use|couldn't bind/i.test(l))) return 'Its address is in use: another copy may still be running.';
  if (end.some((l) => /failed to open|no such file|failed to load model|error loading model/i.test(l))) return 'The model file could not be opened.';
  const error = end.findLast((l) => /^\S+\s+E\s/.test(l));
  return error ? `It stopped with an error: ${error.replace(/^\S+\s+E\s+/, '').trim().slice(0, 160)}` : null;
}

// { startedAt, tries, failure, retrying } or null when there is nothing recent.
export async function lastModelStart(starter, now = Date.now()) {
  if (typeof starter !== 'string' || starter === '') return null;
  const dir = win.join(win.dirname(starter), 'logs');
  let newest = null;
  try {
    for (const name of await fs.readdir(dir)) {
      const m = /^qwen4-run(\d+)\.log$/i.exec(name);
      if (!m) continue;
      const info = await fs.stat(win.join(dir, name));
      const tries = Number(m[1]);
      if (newest === null || tries > newest.tries) newest = { file: win.join(dir, name), info, tries };
    }
    if (newest === null) return null;
    const changed = newest.info.mtimeMs;
    if (now - Math.max(changed, newest.info.birthtimeMs) > FRESH_MS) return null;
    const failure = failureIn(await tailOf(newest.file, newest.info.size));
    return {
      startedAt: newest.info.birthtimeMs,
      tries: newest.tries,
      failure,
      retrying: failure !== null && newest.tries < LAST_TRY && now - changed < RETRY_MS,
    };
  } catch {
    return null;
  }
}
