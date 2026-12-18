// Full access mode: the blocked list, resolveReadable, the file tools with a
// guard, the preferences file and the prompt. Everything runs on temp folders
// with a fake environment, so the real AppData is never touched.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReadGuard } from '../src/core/blocked.js';
import { resolveReadable, resolveInside } from '../src/core/paths.js';
import { listFiles, readFile, searchText } from '../src/core/files.js';
import { openPreferences, DEFAULT_PREFERENCES } from '../src/core/preferences.js';
import { toolDefinitions, buildSystemPrompt } from '../src/core/prompt.js';
import { argumentProblem, PC_ONLY } from '../src/main/actions.js';

const win = path.win32;
const BASE = fs.mkdtempSync(win.join(os.tmpdir(), 'full-access-'));
const HOME = win.join(BASE, 'home');
const ROAMING = win.join(HOME, 'AppData', 'Roaming');
const LOCAL = win.join(HOME, 'AppData', 'Local');
const SYS = win.join(BASE, 'Windows');
const PROJECT = win.join(BASE, 'project');
const OUTSIDE = win.join(BASE, 'outside');
const DATA = win.join(BASE, 'agent-data');
const env = { APPDATA: ROAMING, LOCALAPPDATA: LOCAL, SystemRoot: SYS };

function write(file, text = 'x\n') {
  fs.mkdirSync(win.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

let guard;
test.before(async () => {
  write(win.join(PROJECT, 'src', 'app.js'), 'console.log(1);\n');
  write(win.join(PROJECT, '.env'), 'SECRET=1\n');
  write(win.join(OUTSIDE, 'notes.txt'), 'outside notes\nfind me here\n');
  write(win.join(OUTSIDE, '.env.local'), 'SECRET=2\n');
  write(win.join(OUTSIDE, 'server.pem'), 'KEY\n');
  write(win.join(OUTSIDE, 'keys', 'id_ed25519'), 'KEY\n');
  write(win.join(OUTSIDE, 'vault.kdbx'), 'DB\n');
  write(win.join(HOME, '.ssh', 'config'), 'Host x\n');
  write(win.join(LOCAL, 'Vivaldi', 'User Data', 'Default', 'Cookies'), 'cookies\n');
  write(win.join(LOCAL, 'Vivaldi', 'Application', 'vivaldi.txt'), 'program\n');
  write(win.join(ROAMING, 'Telegram Desktop', 'tdata', 'key'), 'tg\n');
  write(win.join(ROAMING, 'SomeApp', 'config.json'), '{"ok":true}\n');
  write(win.join(LOCAL, 'Packages', 'TheBrowserCompany.Arc_abc', 'LocalCache', 'x'), 'arc\n');
  write(win.join(LOCAL, 'Packages', 'Microsoft.Calculator_1', 'x'), 'calc\n');
  write(win.join(SYS, 'System32', 'drivers', 'etc', 'hosts'), '127.0.0.1\n');
  write(win.join(DATA, 'remote.json'), '{}\n');
  // A junction inside the project that leads into a blocked folder.
  fs.symlinkSync(win.join(HOME, '.ssh'), win.join(PROJECT, 'sshlink'), 'junction');
  guard = await createReadGuard({ env, homeDir: HOME, dataDir: DATA });
});
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

test('the guard blocks the listed folders and names, and nothing else', () => {
  const blocked = [
    [win.join(SYS, 'System32', 'drivers', 'etc', 'hosts'), 'Windows system files'],
    [win.join(LOCAL, 'Vivaldi', 'User Data', 'Default', 'Cookies'), 'browser data'],
    [win.join(HOME, '.ssh', 'config'), 'keys and logins'],
    [win.join(ROAMING, 'Telegram Desktop', 'tdata', 'key'), 'Telegram data'],
    [win.join(DATA, 'remote.json'), "Nekuro's own data"],
    [win.join(OUTSIDE, '.env.local'), 'a .env file'],
    [win.join(PROJECT, '.ENV'), 'a .env file'],
    [win.join(OUTSIDE, 'server.pem'), 'a key or certificate file'],
    [win.join(OUTSIDE, 'keys', 'id_ed25519'), 'a key or certificate file'],
    [win.join(OUTSIDE, 'vault.kdbx'), 'a password database'],
    [win.join(LOCAL, 'Packages', 'TheBrowserCompany.Arc_abc', 'LocalCache', 'x'), 'browser data'],
    ['D:\\$Recycle.Bin\\S-1-5\\file.txt', 'Windows system files'],
    ['C:\\System Volume Information\\x', 'Windows system files'],
    [win.join(HOME, 'NTUSER.DAT'), 'a Windows account file'],
  ];
  for (const [p, label] of blocked) assert.equal(guard.check(p), label, p);
  for (const p of [
    win.join(OUTSIDE, 'notes.txt'),
    win.join(LOCAL, 'Vivaldi', 'Application', 'vivaldi.txt'),
    win.join(ROAMING, 'SomeApp', 'config.json'),
    win.join(LOCAL, 'Packages', 'Microsoft.Calculator_1', 'x'),
    win.join(PROJECT, 'src', 'app.js'),
    win.join(OUTSIDE, 'environment.txt'),
    win.join(OUTSIDE, 'monkey.txt'),
  ]) assert.equal(guard.check(p), null, p);
});

test('resolveReadable reads outside the folder, refuses blocked places, and follows links first', async () => {
  const out = await resolveReadable(PROJECT, win.join(OUTSIDE, 'notes.txt'), guard);
  assert.equal(out.ok, true);
  assert.equal(out.outside, true);
  assert.equal(out.relPath.toLowerCase(), win.join(OUTSIDE, 'notes.txt').toLowerCase());
  const rel = await resolveReadable(PROJECT, '..\\outside\\notes.txt', guard);
  assert.equal(rel.ok, true);
  const inside = await resolveReadable(PROJECT, 'src/app.js', guard);
  assert.deepEqual([inside.ok, inside.relPath, inside.outside], [true, 'src/app.js', false]);

  for (const p of [win.join(HOME, '.ssh', 'config'), '.env', 'sshlink\\config', win.join(OUTSIDE, 'server.pem')]) {
    const r = await resolveReadable(PROJECT, p, guard);
    assert.equal(r.ok, false, p);
    assert.equal(r.blocked, true, p);
    assert.match(r.reason, /blocked list/);
  }
  // Without full access the old rule stands.
  const strict = await resolveInside(PROJECT, win.join(OUTSIDE, 'notes.txt'));
  assert.equal(strict.ok, false);
});

test('the file tools read outside with the guard and leave blocked entries out of lists and searches', async () => {
  const deps = { resolve: (r, q) => resolveReadable(r, q, guard), skip: guard.skipEntry };
  const read = await readFile(PROJECT, { path: win.join(OUTSIDE, 'notes.txt') }, deps);
  assert.equal(read.ok, true);
  assert.match(read.text, /outside notes/);

  const list = await listFiles(PROJECT, { path: OUTSIDE }, deps);
  assert.equal(list.ok, true);
  assert.match(list.text, /notes\.txt/);
  assert.doesNotMatch(list.text, /\.env\.local|server\.pem|vault\.kdbx|id_ed25519/);
  assert.match(list.text, /blocked entr(y was|ies were) left out/);

  const search = await searchText(PROJECT, { query: 'SECRET', path: '..' }, deps);
  assert.equal(search.ok, true);
  assert.doesNotMatch(search.text, /SECRET=/);

  const env = await readFile(PROJECT, { path: '.env' }, deps);
  assert.equal(env.ok, false);
  // Without deps the tools keep the folder rule.
  const plain = await readFile(PROJECT, { path: win.join(OUTSIDE, 'notes.txt') });
  assert.equal(plain.ok, false);
});

test('preferences: off by default, checked, saved, and a damaged file falls back to the defaults', async () => {
  const dir = win.join(BASE, 'prefs');
  const prefs = await openPreferences({ dataDir: dir });
  assert.deepEqual(prefs.get(), { ...DEFAULT_PREFERENCES });
  assert.equal(prefs.get().fullAccess, false);
  assert.equal((await prefs.set({ fullAccess: 'yes' })).ok, false);
  assert.equal((await prefs.set({ browser: 'chrome' })).ok, false);
  assert.equal((await prefs.set({ nope: true })).ok, false);
  assert.equal((await prefs.set({ fullAccess: true, browser: 'mine' })).ok, true);
  const again = await openPreferences({ dataDir: dir });
  assert.equal(again.get().fullAccess, true);
  assert.equal(again.get().browser, 'mine');

  fs.writeFileSync(win.join(dir, 'preferences.json'), '{ broken');
  const fresh = await openPreferences({ dataDir: dir });
  assert.equal(fresh.get().fullAccess, false);
  assert.ok(fs.existsSync(win.join(dir, 'preferences.broken.json')));
});

test('the prompt and tools: unchanged by default, absolute paths described in full access mode', () => {
  const plain = toolDefinitions({ access: 'edit' });
  assert.deepEqual(plain.map((t) => t.function.name), ['list_files', 'find_files', 'search_text', 'read_file', 'edit_file', 'write_file', 'delete_file', 'check_syntax', 'run_command', 'save_notes', 'update_plan']);
  assert.doesNotMatch(JSON.stringify(plain), /anywhere on this PC/);
  const full = toolDefinitions({ access: 'edit', fullAccess: true });
  assert.match(JSON.stringify(full.find((t) => t.function.name === 'read_file')), /anywhere on this PC/);
  const prompt = buildSystemPrompt({ folderName: 'demo', access: 'edit', today: '2026-12-12', fullAccess: true });
  assert.match(prompt, /Full access mode is on/);
  assert.match(prompt, /blocked list/);
  assert.doesNotMatch(buildSystemPrompt({ folderName: 'demo', access: 'edit', today: '2026-12-12' }), /Full access/);
});

test('setPreferences is checked and only the PC may use it', () => {
  assert.equal(argumentProblem('setPreferences', [{ fullAccess: true }]), null);
  assert.notEqual(argumentProblem('setPreferences', []), null);
  assert.notEqual(argumentProblem('setPreferences', ['x']), null);
  assert.ok(PC_ONLY.has('setPreferences'));
  assert.ok(PC_ONLY.has('addFolder'));
  assert.ok(!PC_ONLY.has('send'));
});
