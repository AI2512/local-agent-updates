// preferences.js — the person's own choices, kept in dataDir\preferences.json.
//
// config/settings.json holds fixed paths for this laptop and is read-only in
// the package; the switches the person flips in Settings live here instead.
// A damaged file is renamed to preferences.broken.json and the defaults come
// back: every switch is off by default, so damage can never grant more.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;

export const DEFAULT_PREFERENCES = Object.freeze({
  fullAccess: false,
  webAccess: false,
  browser: 'own',
  computerUse: false,
  remoteControl: false,
  startWithWindows: false,
  commandsWithoutAsking: false,
  notifications: true, // these four are on: they grant nothing
  reviewWork: true, // he checks his work after changes
  fasterRewriting: true,
  updates: true,
  nightUntil: '08:00',
  nightHours: 2,
  nightBlack: true,
});

const BOOLEAN_KEYS = ['fullAccess', 'webAccess', 'computerUse', 'remoteControl', 'startWithWindows', 'commandsWithoutAsking', 'notifications', 'reviewWork', 'fasterRewriting', 'updates', 'nightBlack'];
const BROWSERS = ['own', 'mine']; // Qwen's own window, or the person's browser with the extension

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The problem with one change, or null when it is fine.
export function preferenceProblem(key, value) {
  if (BOOLEAN_KEYS.includes(key)) {
    return typeof value === 'boolean' ? null : `${key} must be true or false.`;
  }
  if (key === 'browser') {
    return BROWSERS.includes(value) ? null : 'browser must be "own" or "mine".';
  }
  if (key === 'nightUntil') return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value)) ? null : 'nightUntil must be a time like 08:00.';
  if (key === 'nightHours') return [1, 2, 3, 4].includes(value) ? null : 'nightHours must be 1, 2, 3 or 4.';
  return `There is no setting called "${key}".`;
}

// Only known keys with valid values survive; everything else is the default.
function clean(data) {
  const out = { ...DEFAULT_PREFERENCES };
  if (!isPlainObject(data)) return out;
  if (data.browser === 'vivaldi') out.browser = 'mine'; // its name up to version 1.0.0
  for (const key of Object.keys(DEFAULT_PREFERENCES)) {
    if (key in data && preferenceProblem(key, data[key]) === null) out[key] = data[key];
  }
  return out;
}

export async function openPreferences({ dataDir }) {
  const file = win.join(dataDir, 'preferences.json');
  let current = { ...DEFAULT_PREFERENCES };
  try {
    const text = await fs.readFile(file, 'utf8');
    try {
      const data = JSON.parse(text);
      if (!isPlainObject(data)) throw new Error('not an object');
      current = clean(data);
    } catch {
      try {
        await fs.rename(file, win.join(dataDir, 'preferences.broken.json'));
      } catch {
        // The defaults stand either way.
      }
    }
  } catch {
    // No file yet: the defaults.
  }

  async function save() {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(tmp, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
    let lastError = null;
    for (let i = 0; i < 10; i++) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (err) {
        lastError = err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    try {
      await fs.rm(tmp, { force: true });
    } catch {
      // Nothing left to do.
    }
    throw lastError;
  }

  return {
    get: () => ({ ...current }),
    // patch: some keys with new values. -> { ok: true, preferences } or { ok: false, reason }.
    async set(patch) {
      if (!isPlainObject(patch)) return { ok: false, reason: 'The settings change must be an object.' };
      const keys = Object.keys(patch);
      if (keys.length === 0) return { ok: false, reason: 'The settings change is empty.' };
      for (const key of keys) {
        const problem = preferenceProblem(key, patch[key]);
        if (problem) return { ok: false, reason: problem };
      }
      const before = current;
      current = { ...current, ...patch };
      try {
        await save();
      } catch (err) {
        current = before;
        return { ok: false, reason: `The settings could not be saved: ${err && err.message ? err.message : err}` };
      }
      return { ok: true, preferences: { ...current } };
    },
  };
}
