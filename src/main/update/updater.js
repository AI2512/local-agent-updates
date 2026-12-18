// updater.js — looks for a new version, downloads it, and restarts into it.
//
// It asks one fixed address for the signed note (bundle.js), at the start and every
// six hours, and sends nothing about the person or the PC. A version that is not
// newer, or that did not work here before, is left alone, so nobody can push an old
// version with a known problem. The download goes into its own folder, and
// src/boot.js starts it. While Qwen works the update waits.

import fs from 'node:fs/promises';
import path from 'node:path';
import { readNote, sha256, unpack } from './bundle.js';
import { compareVersions, readState } from './store.js';

const win = path.win32;
const FIRST_MS = 15 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;
const ASK_MS = 20 * 1000;
const LOAD_MS = 5 * 60 * 1000;
const NOTE_LIMIT = 200 * 1000;

export function createUpdater({
  root, version, electron, address, publicKey, fetch, emit, isBusy, isOn, restart, lost = null,
  now = () => Date.now(), setTimer = setTimeout,
}) {
  let state = { phase: 'idle', checkedAt: null, reason: null }; // idle, checking, loading, ready
  let note = null; // the newer version there is
  let whenFree = false;
  let failedVersion = lost;

  const view = () => ({
    ok: true, version, ready: address !== null, phase: state.phase, checkedAt: state.checkedAt, reason: state.reason, whenFree, lost: failedVersion,
    update: note === null ? null : { version: note.version, date: note.date, news: note.news, size: note.size, needsSetup: note.electron !== electron },
  });

  function tell(patch) {
    state = { ...state, ...patch };
    emit({ type: 'update', update: view() });
  }

  async function check() {
    if (address === null) return { ...view(), ok: false, reason: 'Updates are not set up in this version.' };
    if (state.phase !== 'idle') return view();
    tell({ phase: 'checking', reason: null });
    let reason = null;
    try {
      const res = await fetch(`${address}/latest.json`, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) });
      if (res.status === 404) note = null; // no version was released yet
      else if (!res.ok) reason = `The update page answered with an error (HTTP ${res.status}).`;
      else {
        const text = await res.text();
        const found = text.length <= NOTE_LIMIT ? readNote(text, publicKey) : null;
        if (found === null) reason = 'The update page has a file that is not from the makers of this app, so it was ignored.';
        else note = compareVersions(found.version, version) > 0 && !readState(root).bad.includes(found.version) ? found : null;
      }
    } catch {
      reason = 'The update page could not be reached.';
    }
    tell({ phase: 'idle', checkedAt: now(), reason });
    return view();
  }

  // Downloads the update and puts it next to the others. Nothing is started here.
  async function load() {
    const dir = win.join(root, note.version);
    const fresh = `${dir}.new`;
    const res = await fetch(`${address.replace(/\/latest\/download$/, `/download/v${note.version}`)}/${note.file}`, { redirect: 'follow', signal: AbortSignal.timeout(LOAD_MS) });
    if (!res.ok) throw new Error(`The update could not be downloaded (HTTP ${res.status}).`);
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length !== note.size || sha256(buffer) !== note.sha256) throw new Error('The update arrived damaged, so it was not used. Try again later.');
    await fs.rm(fresh, { recursive: true, force: true });
    await fs.mkdir(fresh, { recursive: true });
    await unpack(buffer, fresh);
    const inside = JSON.parse(await fs.readFile(win.join(fresh, 'package.json'), 'utf8')).version;
    if (inside !== note.version) throw new Error('The update says another version than its note, so it was not used.');
    await fs.writeFile(win.join(fresh, 'complete'), '');
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rename(fresh, dir);
  }

  // later: install as soon as Qwen is free, instead of refusing while he works.
  async function install({ later = false } = {}) {
    if (note === null) return { ok: false, reason: 'There is no newer version.' };
    if (note.electron !== electron) return { ok: false, reason: 'This version needs the new Setup. Download it from the update page.' };
    if (isBusy()) {
      whenFree = later;
      tell({});
      return later ? { ...view() } : { ok: false, busy: true, reason: 'Qwen is working. The update can wait until he is done.' };
    }
    if (state.phase !== 'idle') return { ok: false, reason: 'One moment, the update is already on its way.' };
    tell({ phase: 'loading', reason: null });
    try {
      await load();
    } catch (err) {
      whenFree = false;
      const reason = /^The update/.test(err.message) ? err.message : 'The update could not be downloaded or saved. Try again later.';
      tell({ phase: 'idle', reason });
      return { ok: false, reason };
    }
    if (isBusy()) {
      // He got a task meanwhile: the next start takes the new version anyway.
      whenFree = true;
      tell({ phase: 'idle' });
      return view();
    }
    tell({ phase: 'ready' });
    restart();
    return view();
  }

  async function cancelLater() {
    whenFree = false;
    tell({});
    return view();
  }

  function schedule(ms) {
    const timer = setTimer(async () => {
      if (isOn()) await check();
      schedule(EVERY_MS);
    }, ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  if (address !== null) schedule(FIRST_MS);

  return {
    actions: {
      current: async () => view(),
      check, install, cancelLater,
      seenLost: async () => {
        failedVersion = null;
        tell({});
        return view();
      },
    },
    onEvent(event) {
      if (!event || event.type !== 'task-end' || !whenFree) return;
      const timer = setTimer(() => { if (whenFree && !isBusy()) install(); }, 4000); // the next task in line goes first
      if (timer && typeof timer.unref === 'function') timer.unref();
    },
  };
}
