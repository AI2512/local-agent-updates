// auto-continue.test.js — a task that lost the model goes on when it is back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutoContinue } from '../src/main/auto-continue.js';
import { createMachineInfo, parseMachineInfo } from '../src/main/machine.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup({ enabled = true } = {}) {
  const s = { at: 0, status: 'offline', resumed: [], said: [], timer: null, enabled };
  s.auto = createAutoContinue({
    health: async () => s.status,
    enabled: () => s.enabled,
    resume: async (id) => { s.resumed.push(id); return { ok: true }; },
    emit: (e) => s.said.push(`${e.state}:${e.taskId}`),
    now: () => s.at,
    setTimer: (fn) => { s.timer = fn; return 1; },
    clearTimer: () => { s.timer = null; },
  });
  s.tick = async (ms = 5000) => { s.at += ms; const fn = s.timer; s.timer = null; if (fn) fn(); await flush(); await flush(); };
  s.crash = (after = 600000) => { s.auto.onEvent({ type: 'task-start', taskId: 't' }); s.at += after; s.auto.onEvent({ type: 'task-end', taskId: 't', reason: 'error', connectionLost: true }); };
  return s;
}

test('the task goes on once the model is ready again', async () => {
  const s = setup();
  s.crash();
  assert.equal(s.auto.waitingFor(), 't');
  await s.tick();
  s.status = 'loading';
  await s.tick();
  assert.deepEqual(s.resumed, []);
  s.status = 'ready';
  await s.tick();
  assert.deepEqual(s.resumed, ['t']);
  assert.equal(s.auto.waitingFor(), null);
  assert.deepEqual(s.said, ['waiting:t', 'resumed:t']);
});

test('only a lost connection counts, and only with the switch on', () => {
  const s = setup();
  s.auto.onEvent({ type: 'task-end', taskId: 't', reason: 'done' });
  s.auto.onEvent({ type: 'task-end', taskId: 't', reason: 'error', connectionLost: false });
  s.auto.onEvent({ type: 'task-end', taskId: 't', reason: 'stopped', connectionLost: true });
  assert.equal(s.auto.waitingFor(), null);
  const off = setup({ enabled: false });
  off.crash();
  assert.equal(off.auto.waitingFor(), null);
  assert.deepEqual(off.said, []);
});

test('it can be cancelled, and a new run ends the wait', async () => {
  const s = setup();
  s.crash();
  assert.equal(s.auto.cancel('other'), false);
  assert.equal(s.auto.cancel('t'), true);
  s.status = 'ready';
  await s.tick();
  assert.deepEqual(s.resumed, []);
  s.crash();
  s.auto.onEvent({ type: 'task-start', taskId: 'x' });
  assert.equal(s.auto.waitingFor(), null);
});

test('after 15 minutes without the model it gives up', async () => {
  const s = setup();
  s.crash();
  await s.tick(16 * 60000);
  assert.equal(s.auto.waitingFor(), null);
  assert.deepEqual(s.said, ['waiting:t', 'gave-up:t']);
});

test('a model that crashes at once every time is tried 5 times; a long run starts the count again', () => {
  const s = setup();
  for (let i = 0; i < 5; i++) s.crash(1000);
  assert.equal(s.auto.waitingFor(), 't');
  s.crash(1000);
  assert.equal(s.auto.waitingFor(), null);
  assert.equal(s.said.at(-1), 'gave-up:t');
  const ok = setup();
  for (let i = 0; i < 20; i++) ok.crash(600000);
  assert.equal(ok.auto.waitingFor(), 't');
});

test('the card: numbers from nvidia-smi, one question at a time, kept for 5 seconds', async () => {
  assert.deepEqual(parseMachineInfo('83, 6630, 8151, Not Active, Active\n'), { ok: true, temperature: 83, memoryUsed: 6630, memoryTotal: 8151, slowed: true });
  assert.equal(parseMachineInfo('[N/A], 1, 2').ok, false);
  assert.equal(parseMachineInfo('').ok, false);
  let asked = 0;
  let at = 0;
  const info = createMachineInfo({ now: () => at, execFile: (file, args, options, cb) => { asked += 1; setImmediate(() => cb(null, '70, 100, 200, Not Active, Not Active')); } });
  const [a, b] = await Promise.all([info(), info()]);
  assert.equal(a, b);
  await info();
  assert.equal(asked, 1);
  at = 6000;
  await info();
  assert.equal(asked, 2);
  const none = createMachineInfo({ execFile: () => { throw new Error('ENOENT'); } });
  assert.equal((await none()).ok, false);
});
