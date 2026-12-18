// safety.test.js — a mistake is written down and does not close the app; a page that died
// comes back, but not for ever. And the words that switch the hacker look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSafety } from '../src/main/safety.js';
import { openTasks } from '../src/core/tasks.js';
import { commandHint, matrixCommand } from '../src/ui/theme.js';

async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'la-safe-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('an error is noted and the app goes on', async (t) => {
  t.mock.method(console, 'error', () => {});
  const dataDir = await tmp(t);
  const proc = new EventEmitter();
  createSafety({ dataDir }).watchProcess(proc);
  proc.emit('uncaughtException', new Error('first'));
  proc.emit('unhandledRejection', 'second');
  const log = await fs.readFile(path.join(dataDir, 'errors.log'), 'utf8');
  assert.match(log, /uncaught error: Error: first/);
  assert.match(log, /unhandled rejection: second/);
});

test('a page that died is loaded again, at most three times in five minutes', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dataDir = await tmp(t);
  let reloads = 0;
  let clock = 0;
  const webContents = Object.assign(new EventEmitter(), { reload: () => { reloads += 1; } });
  let closing = false;
  createSafety({ dataDir, now: () => clock }).watchWindow({ webContents, isDestroyed: () => false }, { isClosing: () => closing });
  const die = (reason = 'crashed') => { webContents.emit('render-process-gone', {}, { reason, exitCode: 1 }); t.mock.timers.tick(300); };
  for (let i = 0; i < 5; i++) die();
  assert.equal(reloads, 3);
  clock = 6 * 60 * 1000;
  die();
  assert.equal(reloads, 4, 'later it counts anew');
  die('clean-exit');
  closing = true;
  die();
  assert.equal(reloads, 4, 'a window that closes is left alone');
});

test('a save with nothing new leaves the file alone; the light answer has no conversation', async (t) => {
  const dataDir = await tmp(t);
  const tasks = await openTasks({ dataDir });
  const { task } = await tasks.create('f1', 'A');
  await tasks.save(task.id, { messages: [{ role: 'user', content: 'hi' }], effort: 'low' });
  const file = (await fs.readdir(dataDir, { recursive: true })).find((f) => f.endsWith(`${task.id}.json`));
  await fs.writeFile(path.join(dataDir, file), 'untouched');
  assert.deepEqual(await tasks.save(task.id, { messages: [{ role: 'user', content: 'hi' }], effort: 'low' }), { ok: true });
  assert.equal(await fs.readFile(path.join(dataDir, file), 'utf8'), 'untouched');
  await tasks.save(task.id, { messages: [], effort: 'low' });
  const light = await tasks.info(task.id);
  assert.deepEqual(light.task.data, { effort: 'low' });
  assert.deepEqual((await (await openTasks({ dataDir })).load(task.id)).task.data, { messages: [], effort: 'low' });
});

test('/matrix switches the look and is never sent', () => {
  assert.deepEqual(['/matrix', ' /MATRIX ', '/matrix on', '/matrix off'].map((x) => matrixCommand(x, false)), [true, true, true, false]);
  assert.equal(matrixCommand('/matrix', true), false);
  for (const text of ['matrix', '/matrix please', 'what is /matrix', '/mat']) assert.equal(matrixCommand(text, false), null);
  assert.equal(commandHint('/ma', false), '/matrix turns the hacker theme on');
  assert.equal(commandHint('hello', false), null);
});
