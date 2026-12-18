// folder-lock.test.js: the folder lock (commands at Low integrity), with a fake
// compiler and a fake icacls. The real lock is checked on this PC by the
// builder's feature-lock check.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createFolderLock, lockFor, LOWRUN_VAR, LOCK_RULE, DENIED_NOTE } from '../src/main/folder-lock.js';
import { createRunner } from '../src/core/runner.js';
import { createToolRunner } from '../src/core/tools.js';
import { deliverDownload } from '../src/main/web/downloads.js';
import { openPreferences } from '../src/core/preferences.js';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createConversation } from '../src/ui/conversation.js';
import { createConversationView } from '../src/ui/conversation-view.js';

installDom();

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lock-'));
}

function fakeLock({ compileFails = false, labelFails = false } = {}) {
  const dataDir = tempDir();
  const calls = [];
  let compiles = 0;
  const execFile = (exe, args, opts, cb) => {
    calls.push(args);
    setTimeout(() => (labelFails ? cb(new Error('icacls failed'), '', 'Access is denied.') : cb(null, 'Successfully processed 1 files', '')), 1);
  };
  const compile = async () => {
    compiles++;
    if (compileFails) throw new Error('no compiler');
    return 'C:\\data\\bin\\lowrun.exe';
  };
  const lock = createFolderLock({ appDir: 'C:\\app', dataDir, env: { SystemRoot: 'C:\\Windows' }, execFile, compile });
  return { lock, calls, dataDir, compiles: () => compiles };
}

test('prepare compiles once, labels the private home and the folder Low, and remembers the folder', async () => {
  const { lock, calls, dataDir, compiles } = fakeLock();
  assert.deepEqual(await lock.prepare('D:\\work\\proj'), { ok: true });
  assert.deepEqual(calls[0], [path.win32.join(dataDir, 'sandbox', 'home'), '/setintegritylevel', '(OI)(CI)low']);
  assert.deepEqual(calls[1], ['D:\\work\\proj', '/setintegritylevel', '(OI)(CI)low']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'sandbox', 'labels.json'), 'utf8')), ['D:\\work\\proj']);
  // The second run refreshes the label in the background (files moved in since).
  assert.deepEqual(await lock.prepare('D:\\Work\\Proj'), { ok: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 3);
  assert.equal(compiles(), 1);
  assert.deepEqual(lock.status(), { ok: true, reason: null });
});

test('a lock that cannot start says why, and tries again next time', async () => {
  const { lock, compiles } = fakeLock({ compileFails: true });
  const first = await lock.prepare('D:\\work\\proj');
  assert.equal(first.ok, false);
  assert.match(first.reason, /folder lock could not start: no compiler/);
  assert.equal(lock.status().ok, false);
  await lock.prepare('D:\\work\\proj');
  assert.equal(compiles(), 2);
});

test('a folder that cannot be labelled is not locked', async () => {
  const { lock } = fakeLock({ labelFails: true });
  const result = await lock.prepare('D:\\work\\proj');
  assert.equal(result.ok, false);
  assert.match(result.reason, /could not/);
});

test('wrap sends the whole command line in one variable and moves temp files and caches home', async () => {
  const { lock, dataDir } = fakeLock();
  await lock.prepare('D:\\work\\proj');
  const spec = lock.wrap({ exe: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/s', '/c', '"chcp 65001>nul & npm install"'], env: { Temp: 'C:\\old', PATH: 'C:\\bin', PIP_CACHE_DIR: 'x' }, cwd: 'D:\\work\\proj', verbatim: true });
  const home = path.win32.join(dataDir, 'sandbox', 'home');
  assert.equal(spec.exe, 'C:\\data\\bin\\lowrun.exe');
  assert.deepEqual(spec.args, []);
  assert.equal(spec.cwd, 'D:\\work\\proj');
  assert.equal(spec.env[LOWRUN_VAR], '"C:\\Windows\\System32\\cmd.exe" /d /s /c "chcp 65001>nul & npm install"');
  assert.equal(spec.env.TEMP, path.win32.join(home, 'temp'));
  assert.equal(spec.env.Temp, undefined, 'the old temp variable is still there in another case');
  assert.equal(spec.env.PIP_CACHE_DIR, path.win32.join(home, 'pip-cache'));
  assert.equal(spec.env.PATH, 'C:\\bin');
  assert.equal(spec.deniedNote, DENIED_NOTE);
});

test('reconcile takes the label off folders that left, and keeps the rest', async () => {
  const { lock, calls, dataDir } = fakeLock();
  const kept = tempDir();
  const gone = tempDir();
  await lock.prepare(kept);
  await lock.prepare(gone);
  calls.length = 0;
  await lock.reconcile([kept]);
  assert.deepEqual(calls, [[gone, '/setintegritylevel', '(OI)(CI)medium']]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'sandbox', 'labels.json'), 'utf8')), [kept]);
});

const approvals = (allowed = false) => ({ allowsCommands: () => allowed });

test('lockFor: a locked edit folder gets the rule, locked commands, and the no-asking switch', async () => {
  const prepared = [];
  const folderLock = { prepare: async (p) => { prepared.push(p); return { ok: true }; }, wrap: (spec) => ({ ...spec, wrapped: true }) };
  let prefs = { commandsWithoutAsking: false };
  const lock = await lockFor({ folderLock, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: approvals(), getPreferences: () => prefs, baseEnv: { SystemRoot: 'C:\\Windows' } });
  assert.deepEqual(prepared, ['D:\\p']);
  assert.equal(lock.rule, LOCK_RULE);
  assert.equal(lock.options.lockReason, null);
  assert.equal(lock.options.lockedCommand('dir').wrapped, true);
  assert.equal(lock.options.allowsCommands(), false);
  prefs = { commandsWithoutAsking: true };
  assert.equal(lock.options.allowsCommands(), true, 'the switch is read live');
});

test('lockFor: without a working lock the switch does nothing and the card says why', async () => {
  const folderLock = { prepare: async () => ({ ok: false, reason: 'The folder could not be locked: x' }) };
  const lock = await lockFor({ folderLock, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: approvals(), getPreferences: () => ({ commandsWithoutAsking: true }), baseEnv: {} });
  assert.equal(lock.rule, '');
  assert.equal(lock.options.lockedCommand, null);
  assert.equal(lock.options.lockReason, 'The folder could not be locked: x');
  assert.equal(lock.options.allowsCommands(), false);
  // "Allow all commands in this task" still works: it is the person's own click.
  const clicked = await lockFor({ folderLock, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: approvals(true), getPreferences: () => ({}), baseEnv: {} });
  assert.equal(clicked.options.allowsCommands(), true);
});

test('lockFor: a read folder is never labelled, and no lock at all changes nothing', async () => {
  let prepared = 0;
  const folderLock = { prepare: async () => { prepared++; return { ok: true }; } };
  await lockFor({ folderLock, folder: { path: 'D:\\p', access: 'read' }, taskId: 't1', approvals: approvals(), getPreferences: () => ({}), baseEnv: {} });
  assert.equal(prepared, 0);
  const none = await lockFor({ folderLock: null, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: approvals(), getPreferences: () => ({}), baseEnv: {} });
  assert.equal(none.options.lockReason, null);
  assert.equal(none.options.lockedCommand, null);
});

function spawnPrinting(text, exitCode) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 77;
    setTimeout(() => { child.stdout.emit('data', Buffer.from(text)); child.emit('close', exitCode); }, 0);
    return child;
  };
}

test('the runner adds the lock note when a locked command was refused a write', async () => {
  const make = (text, code) => createRunner({ spawn: spawnPrinting(text, code), killTree: async () => {}, makeTempDir: async () => 'C:\\t', removeTempDir: async () => {} });
  const denied = await make('Access is denied.\r\n', 1).run({ exe: 'x', args: [], env: {}, cwd: 'D:\\p', verbatim: true, deniedNote: DENIED_NOTE });
  assert.ok(denied.text.endsWith(DENIED_NOTE));
  const fine = await make('done\r\n', 0).run({ exe: 'x', args: [], env: {}, cwd: 'D:\\p', verbatim: true, deniedNote: DENIED_NOTE });
  assert.equal(fine.text, 'done\r\n');
  const unlocked = await make('Access is denied.\r\n', 1).run({ exe: 'x', args: [], env: {}, cwd: 'D:\\p', verbatim: true });
  assert.ok(!unlocked.text.includes(DENIED_NOTE));
});

function toolRunner({ lockedCommand = null, lockReason = null, allowed = false }) {
  const specs = [];
  const asked = [];
  const runTool = createToolRunner({
    folder: { id: 'f1', path: 'D:\\p', name: 'p', access: 'edit', autoRun: true },
    taskId: 't1',
    changes: {},
    runner: { run: async (spec) => { specs.push(spec); return { ok: true, exitCode: 0, text: 'ok\n', timedOut: false, stopped: false }; } },
    classify: async () => ({ mode: 'ask', why: 'npm install is not on the safe list.' }),
    checkSyntax: async () => ({ mode: 'refuse', reason: 'No.' }),
    baseEnv: { SystemRoot: 'C:\\Windows' },
    askPerson: (request) => { asked.push(request); return new Promise(() => {}); },
    isAcceptAll: () => false,
    allowsCommands: () => allowed,
    lockedCommand,
    lockReason,
    onEvent: () => {},
  });
  return { run: (command) => runTool({ callId: 'c1', name: 'run_command', args: JSON.stringify({ command }) }), specs, asked };
}

test('with the lock and no asking, a command runs locked without a card', async () => {
  const t = toolRunner({ lockedCommand: (command) => ({ exe: 'lowrun.exe', args: [], env: { CMD: command }, cwd: 'D:\\p', verbatim: true, deniedNote: 'N' }), allowed: true });
  const result = await t.run('npm install');
  assert.equal(result.failed, false);
  assert.equal(t.asked.length, 0);
  assert.equal(t.specs[0].exe, 'lowrun.exe');
  assert.equal(t.specs[0].env.CMD, 'npm install');
  assert.equal(t.specs[0].deniedNote, 'N');
});

test('the card is told whether the command runs locked, or why not', async () => {
  const locked = toolRunner({ lockedCommand: () => ({ exe: 'lowrun.exe', args: [], env: {}, cwd: 'D:\\p' }) });
  locked.run('npm install');
  const unlocked = toolRunner({ lockReason: 'The folder could not be locked: x' });
  unlocked.run('npm install');
  const plain = toolRunner({});
  plain.run('npm install');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(locked.asked[0].locked, true);
  assert.equal(unlocked.asked[0].lockNote, 'The folder could not be locked: x');
  assert.equal('locked' in plain.asked[0] || 'lockNote' in plain.asked[0], false);
});

function cardText(request) {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'approval', taskId: 't1', approvalId: 'a1', callId: 'c1', request });
  const container = new FakeElement('div');
  createConversationView(container, {}).render(store.snapshot(), 5000);
  return findAll(container, 'approval-card')[0].textContent;
}

test('the command card says when the folder lock holds, and when it does not', () => {
  const base = { kind: 'command', command: 'npm install', folder: 'D:\\p' };
  assert.match(cardText({ ...base, locked: true }), /Runs with the folder lock: it cannot change anything outside this folder\./);
  const without = cardText({ ...base, lockNote: 'The folder could not be locked: x' });
  assert.match(without, /This command can reach files outside your folder\./);
  assert.match(without, /will run without the folder lock: The folder could not be locked: x/);
});

test('a download is copied into downloads\\ with a free name, and the original is removed', () => {
  const folder = tempDir();
  const src = tempDir();
  const a = path.join(src, 'a.zip');
  fs.writeFileSync(a, 'one');
  assert.deepEqual(deliverDownload(a, folder, 'tool.zip'), { ok: true, relPath: 'downloads\\tool.zip' });
  assert.equal(fs.existsSync(a), false);
  const b = path.join(src, 'b.zip');
  fs.writeFileSync(b, 'two');
  assert.deepEqual(deliverDownload(b, folder, 'tool.zip'), { ok: true, relPath: 'downloads\\tool (1).zip' });
  assert.equal(fs.readFileSync(path.join(folder, 'downloads', 'tool (1).zip'), 'utf8'), 'two');
  const c = path.join(src, 'c');
  fs.writeFileSync(c, 'x');
  assert.equal(deliverDownload(c, folder, '..\\..\\evil.txt').relPath, 'downloads\\evil.txt');
});

test('the commands switch is off by default and can be turned on', async () => {
  const dataDir = tempDir();
  const prefs = await openPreferences({ dataDir });
  assert.equal(prefs.get().commandsWithoutAsking, false);
  const result = await prefs.set({ commandsWithoutAsking: true });
  assert.equal(result.ok, true);
  assert.equal(prefs.get().commandsWithoutAsking, true);
  assert.equal((await prefs.set({ commandsWithoutAsking: 'yes' })).ok, false);
});
