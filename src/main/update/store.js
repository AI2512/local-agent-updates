// store.js — the downloaded versions of the app, and which one starts.
//
// An update never changes the installed files. It is a folder of its own in the
// app's data (app\1.1.0\src …), and the start (src/boot.js) takes the newest
// version that is known to work. The installed one is always there as the last way
// back.
//
// state.json: { good: "1.1.0", trying: { version, starts }, bad: ["1.2.0"], lost: "1.2.0" }.
// A new version counts as good once its window has asked for its first data. When it
// was started twice and never got there, it is bad and the one before it runs.

import fs from 'node:fs';
import path from 'node:path';

const win = path.win32;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const STARTS = 2;

export const isVersion = (text) => typeof text === 'string' && VERSION.test(text);

export function compareVersions(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

export function readState(root) {
  try {
    const s = JSON.parse(fs.readFileSync(win.join(root, 'state.json'), 'utf8'));
    const trying = s.trying && isVersion(s.trying.version) ? { version: s.trying.version, starts: Number(s.trying.starts) || 0 } : null;
    return { good: isVersion(s.good) ? s.good : null, trying, bad: Array.isArray(s.bad) ? s.bad.filter(isVersion) : [], lost: isVersion(s.lost) ? s.lost : null };
  } catch {
    return { good: null, trying: null, bad: [], lost: null };
  }
}

export function writeState(root, state) {
  fs.mkdirSync(root, { recursive: true });
  const file = win.join(root, 'state.json');
  fs.writeFileSync(`${file}.new`, JSON.stringify(state));
  fs.renameSync(`${file}.new`, file);
}

// The downloaded versions that are complete, newest first.
export function downloaded(root) {
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  return names.filter((name) => isVersion(name) && fs.existsSync(win.join(root, name, 'src', 'main', 'main.js')) && fs.existsSync(win.join(root, name, 'complete')))
    .sort((a, b) => compareVersions(b, a));
}

// Which version this start uses: { version, dir }, dir null for the installed one.
export function chooseVersion({ root, installed }) {
  const state = readState(root);
  if (state.trying && state.trying.starts >= STARTS) {
    // It was started and never showed its window.
    state.bad = [...new Set([...state.bad, state.trying.version])];
    state.lost = state.trying.version;
    state.trying = null;
  }
  const version = downloaded(root).find((v) => compareVersions(v, installed) > 0 && !state.bad.includes(v)) || null;
  if (version !== null && version !== state.good) {
    state.trying = { version, starts: state.trying && state.trying.version === version ? state.trying.starts + 1 : 1 };
  } else state.trying = null;
  try {
    writeState(root, state);
  } catch {
    // Without a note about this start, only what is known to be good may run.
    if (version !== state.good) return { version: installed, dir: null };
  }
  return version === null ? { version: installed, dir: null } : { version, dir: win.join(root, version) };
}

// Its code could not even be loaded.
export function markBad(root, version) {
  const state = readState(root);
  writeState(root, { ...state, trying: null, bad: [...new Set([...state.bad, version])], lost: version });
}

// The window works. Older downloads go, except the one before this.
export function markGood(root, version) {
  const state = readState(root);
  if (state.good === version && state.trying === null) return;
  writeState(root, { ...state, good: version, trying: null });
  for (const old of downloaded(root).filter((v) => compareVersions(v, version) < 0).slice(1)) {
    fs.rmSync(win.join(root, old), { recursive: true, force: true });
  }
}

// Tells once that a version did not start.
export function takeLost(root) {
  const state = readState(root);
  if (state.lost !== null) writeState(root, { ...state, lost: null });
  return state.lost;
}
