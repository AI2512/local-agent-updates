// update.test.js — updates: which version starts, the way back, the signature, and
// what the updater refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { pack, readNote, safePath, sha256, signNote, unpack } from '../src/main/update/bundle.js';
import { chooseVersion, compareVersions, downloaded, markBad, markGood, readState, takeLost } from '../src/main/update/store.js';
import { createUpdater } from '../src/main/update/updater.js';
import { barLabel, updateText } from '../src/ui/update-view.js';

const keys = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const pem = (k) => k.export({ type: 'spki', format: 'pem' });

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'la-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(root, version, { complete = true } = {}) {
  fs.mkdirSync(path.join(root, version, 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(root, version, 'src', 'main', 'main.js'), '');
  if (complete) fs.writeFileSync(path.join(root, version, 'complete'), '');
}
const choose = (root, installed = '1.0.0') => { const c = chooseVersion({ root, installed }); return c.dir === null ? `installed ${c.version}` : c.version; };

test('versions are compared as numbers', () => {
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('the newest complete version starts, and counts as good once its window works', (t) => {
  const root = path.join(tmp(t), 'app');
  assert.equal(choose(root), 'installed 1.0.0');
  for (const v of ['0.9.0', '1.1.0', '1.10.0']) put(root, v);
  put(root, '1.11.0', { complete: false });
  assert.deepEqual(downloaded(root), ['1.10.0', '1.1.0', '0.9.0']);
  assert.equal(choose(root), '1.10.0');
  assert.deepEqual(readState(root).trying, { version: '1.10.0', starts: 1 });
  markGood(root, '1.10.0');
  assert.deepEqual(readState(root), { good: '1.10.0', trying: null, bad: [], lost: null });
  assert.deepEqual(downloaded(root), ['1.10.0', '1.1.0'], 'one earlier version stays');
  // A newer Setup was installed over it.
  assert.equal(choose(root, '1.12.0'), 'installed 1.12.0');
});

test('a version that never shows its window gets two starts, then the one before runs', (t) => {
  const root = path.join(tmp(t), 'app');
  put(root, '1.1.0');
  choose(root);
  markGood(root, '1.1.0');
  put(root, '1.2.0');
  assert.deepEqual([choose(root), choose(root), choose(root), choose(root)], ['1.2.0', '1.2.0', '1.1.0', '1.1.0']);
  assert.deepEqual(readState(root).bad, ['1.2.0']);
  assert.equal(takeLost(root), '1.2.0');
  assert.equal(takeLost(root), null, 'told once');
  put(root, '1.3.0');
  assert.equal(choose(root), '1.3.0');
  markBad(root, '1.3.0');
  assert.equal(choose(root), '1.1.0');
  fs.writeFileSync(path.join(root, 'state.json'), '{broken');
  assert.equal(choose(root), '1.3.0', 'a lost state is no reason not to start');
});

test('an update is packed and unpacked, and nothing can leave its folder', async (t) => {
  const dir = tmp(t);
  const app = path.join(dir, 'app');
  for (const [name, text] of [['src/main/main.js', 'main'], ['src/ui/a b.css', 'x'], ['extension/page-reader.js', 'r'], ['package.json', '{"version":"1.1.0"}'], ['config/settings.json', 'mine'], ['runtime/node.exe', 'big']]) {
    fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
    fs.writeFileSync(path.join(app, name), text);
  }
  const out = path.join(dir, 'out');
  await unpack(await pack(app), out);
  assert.equal(fs.readFileSync(path.join(out, 'src', 'ui', 'a b.css'), 'utf8'), 'x');
  assert.equal(fs.existsSync(path.join(out, 'config')), false, 'the settings of a PC are never in an update');
  for (const bad of ['../x', 'src/../../x', 'src\\x', 'C:/x', '/src/x', 'config/settings.json', 'src/', 'src/a.', 'src/nul', 'src/con.js', 'src/a:b', 'boot.js']) assert.equal(safePath(bad), false, bad);
  const evil = gzipSync(JSON.stringify({ format: 1, files: [{ path: 'src/../../evil.js', data: '' }] }));
  await assert.rejects(unpack(evil, path.join(dir, 'evil')), /wrong place/);
});

const note = { version: '1.1.0', date: '2026-12-17', news: ['New.'], electron: '45.0.0', file: 'update-1.1.0.bin', size: 10, sha256: 'a'.repeat(64) };

test('only a note signed with the release key is read', () => {
  const text = signNote(note, keys.privateKey);
  assert.deepEqual(readNote(text, pem(keys.publicKey)), note);
  assert.equal(readNote(text, pem(other.publicKey)), null);
  assert.equal(readNote(text.replace('1.1.0', '9.9.9'), pem(keys.publicKey)), null);
  assert.equal(readNote(signNote({ ...note, file: '../x' }, keys.privateKey), pem(keys.publicKey)), null);
  assert.equal(readNote('', pem(keys.publicKey)), null);
});

async function world(t, { version = '1.0.0' } = {}) {
  const dir = tmp(t);
  const app = path.join(dir, 'source');
  fs.mkdirSync(path.join(app, 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(app, 'src', 'main', 'main.js'), 'new');
  fs.writeFileSync(path.join(app, 'package.json'), '{"version":"1.1.0"}');
  const file = await pack(app);
  const w = { root: path.join(dir, 'app'), busy: false, restarts: 0, asked: [], status: 200, file, events: [], later: [] };
  w.note = signNote({ ...note, size: file.length, sha256: sha256(file) }, keys.privateKey);
  w.updater = createUpdater({
    root: w.root, version, electron: '45.0.0', address: 'https://x/releases/latest/download', publicKey: pem(keys.publicKey), emit: (e) => w.events.push(e),
    isBusy: () => w.busy, isOn: () => true, restart: () => { w.restarts += 1; }, setTimer: (f) => { w.later.push(f); },
    fetch: async (url) => { w.asked.push(url); return url.endsWith('latest.json') ? { ok: w.status === 200, status: w.status, text: async () => w.note } : { ok: true, status: 200, arrayBuffer: async () => w.file }; },
  });
  return w;
}

test('a new version is found, installed next to the old one, and started', async (t) => {
  const w = await world(t);
  const found = await w.updater.actions.check();
  assert.deepEqual([found.update.version, found.update.needsSetup], ['1.1.0', false]);
  assert.equal((await w.updater.actions.install()).ok, true);
  assert.deepEqual(w.asked, ['https://x/releases/latest/download/latest.json', 'https://x/releases/download/v1.1.0/update-1.1.0.bin']);
  assert.equal(w.restarts, 1);
  assert.equal(choose(w.root), '1.1.0');
});

test('older, equal, unsigned, damaged and already failed versions are refused', async (t) => {
  for (const version of ['1.1.0', '1.2.0']) assert.equal((await (await world(t, { version })).updater.actions.check()).update, null);
  const unsigned = await world(t);
  unsigned.note = signNote(note, other.privateKey);
  const answer = await unsigned.updater.actions.check();
  assert.deepEqual([answer.update, /not from the makers/.test(answer.reason)], [null, true]);
  const damaged = await world(t);
  await damaged.updater.actions.check();
  damaged.file = Buffer.concat([damaged.file.subarray(0, -1), Buffer.from('x')]);
  assert.match((await damaged.updater.actions.install()).reason, /damaged/);
  assert.deepEqual([damaged.restarts, downloaded(damaged.root)], [0, []]);
  const failed = await world(t);
  markBad(failed.root, '1.1.0');
  assert.equal((await failed.updater.actions.check()).update, null);
  const none = await world(t);
  none.status = 404;
  assert.deepEqual([(await none.updater.actions.check()).update, (await none.updater.actions.check()).reason], [null, null], 'nothing was released yet');
});

test('it never interrupts Qwen: it waits until he is done when told so', async (t) => {
  const w = await world(t);
  w.busy = true;
  await w.updater.actions.check();
  assert.deepEqual([(await w.updater.actions.install()).busy, w.restarts], [true, 0]);
  assert.equal((await w.updater.actions.install({ later: true })).whenFree, true);
  w.later.length = 0;
  w.updater.onEvent({ type: 'task-end' });
  w.later.pop()(); // the next task in line runs already
  assert.equal(w.restarts, 0);
  w.busy = false;
  w.updater.onEvent({ type: 'task-end' });
  w.later.pop()();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(w.restarts, 1);
});

test('the window says it in words', () => {
  const u = { ready: true, version: '1.0.0', phase: 'idle', checkedAt: 1000, reason: null, whenFree: false, update: null };
  assert.equal(updateText(u, 1000 + 3 * 3600000), 'Version 1.0.0 is the newest one, checked 3 h ago.');
  assert.equal(barLabel(u), null);
  const n = { ...u, update: { version: '1.1.0' } };
  assert.equal(updateText(n), 'You have version 1.0.0. Version 1.1.0 is ready.');
  assert.deepEqual([barLabel(n), barLabel({ ...n, whenFree: true }), barLabel({ ...n, phase: 'loading' })], ['Update to 1.1.0', 'Version 1.1.0 comes when he is done', 'Updating']);
});
