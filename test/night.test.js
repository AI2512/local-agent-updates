// night.test.js — a whole night with a pretended clock: the checks, the problems
// that are told at once, the end and the summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createNight, duration, nextTime, summaryText } from '../src/main/night.js';
import { nightChecks, readUpdates } from '../src/main/night-checks.js';

const MIN = 60000;
async function world(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'la-night-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const w = { dataDir, at: new Date(2026, 11, 16, 23, 30).getTime(), said: [], awake: null, black: 0, card: { ok: true, temperature: 80, slowed: false }, free: 100e9 };
  w.state = { running: ['a'], queue: [], queuePaused: false, continuing: null, approvals: [], model: 'ready', tasks: [{ id: 'a', title: 'Fix the game' }, { id: 'b', title: 'Second' }] };
  w.night = createNight({
    dataDir, now: () => w.at, every: () => 1, clear() {}, emit() {}, tell: (x) => w.said.push(x), keepAwake: (on) => { w.awake = on; }, screen: { on: () => { w.black += 1; } },
    getState: async () => w.state, machineInfo: async () => w.card, freeSpace: async () => w.free,
  });
  w.pass = async (minutes, each = () => {}) => { for (let i = 0; i < minutes; i++) { w.at += MIN; each(i); await w.night.look(); } };
  w.work = () => { w.night.onEvent({ type: 'tool-start', name: 'read_file' }); w.night.onEvent({ type: 'turn-end', tokens: 100 }); };
  return w;
}

test('a quiet night: checks on time, a summary in the morning, no messages before', async (t) => {
  const w = await world(t);
  assert.equal((await w.night.start({ until: '08:00', hours: 2, black: true })).ok, true);
  assert.deepEqual([w.awake, w.black, w.night.isOn()], [true, 1, true]);
  await w.pass(8 * 60 + 29, w.work);
  assert.deepEqual(w.said, []);
  const { night } = w.night.current();
  assert.deepEqual(night.checks.map((c) => [new Date(c.at).toTimeString().slice(0, 5), c.newSteps, c.maxTemp]), [['01:30', 120, 80], ['03:30', 120, 80], ['05:30', 120, 80], ['07:30', 120, 80]]);
  await w.pass(1, w.work);
  const { summary } = w.night.current();
  assert.deepEqual([summary.reason, summary.steps, summary.tokens, duration(summary.worked), summary.stillRunning], ['morning', 510, 51000, '8 h 30 min', true]);
  assert.match(w.said[0], /^The night is over\. Qwen still works\.\nHe worked 8 h 30 min and took 510 steps\. Warmest: 80 °C\.$/);
  // The PC stays awake until he is done.
  assert.equal(w.awake, true);
  w.night.onEvent({ type: 'task-end', taskId: 'a', reason: 'done' });
  assert.equal(w.awake, false);
  assert.equal((await fs.readdir(path.join(w.dataDir, 'nights'))).length, 1);
  w.night.seen();
  assert.equal(w.night.current().summary, null);
});

test('it ends early when all work is done, also after a task from the line', async (t) => {
  const w = await world(t);
  w.state.queue = ['b'];
  await w.night.start({ until: '08:00' });
  await w.pass(30, w.work);
  w.night.onEvent({ type: 'task-end', taskId: 'a', reason: 'done' });
  Object.assign(w.state, { running: [] });
  await w.pass(1);
  Object.assign(w.state, { running: ['b'], queue: [] });
  await w.pass(30, w.work);
  w.night.onEvent({ type: 'task-end', taskId: 'b', reason: 'error' });
  Object.assign(w.state, { running: [] });
  await w.pass(5);
  const { summary } = w.night.current();
  assert.equal(summary.reason, 'done');
  assert.deepEqual(summary.tasks.map((x) => [x.title, x.reason]), [['Fix the game', 'done'], ['Second', 'error']]);
  assert.equal(w.awake, false);
  assert.match(summaryText(summary), /All work is done since 00:3\d\.[\s\S]*Done: Fix the game\nEnded with an error: Second/);
});

test('heat, silence, a lost model, a full disk and a waiting card are told at once, and not every minute', async (t) => {
  const w = await world(t);
  await w.night.start({ until: '08:00' });
  w.card = { ok: true, temperature: 91, slowed: true };
  await w.pass(30, w.work);
  assert.deepEqual(w.said, ['Night mode: the graphics card is at 91 °C and slows down because of the heat.']);
  w.card = { ok: true, temperature: 80, slowed: false };
  await w.pass(21);
  assert.match(w.said[1], /nothing has moved for 21 min/);
  w.night.onEvent({ type: 'tool-start', name: 'run_command' });
  await w.pass(60);
  assert.equal(w.said.length, 2, 'a command may run for an hour');
  w.work();
  w.state.model = 'offline';
  await w.pass(6, w.work);
  assert.match(w.said[2], /Qwen4 stopped and did not come back/);
  w.state.model = 'ready';
  w.free = 2e9;
  w.state.approvals = [{}];
  await w.pass(3, w.work);
  assert.deepEqual(w.said.slice(3), ['Night mode: only 2.0 GB are free on the disk.', 'Night mode: Qwen waits for your OK.']);
  assert.equal(w.night.current().night.problems.length, 5);
  assert.equal((await w.night.stop()).summary.reason, 'stopped');
});

test('it does not start without work or without a time', async (t) => {
  const w = await world(t);
  assert.match((await w.night.start({ until: 'soon' })).reason, /Choose a time/);
  w.state.running = [];
  assert.match((await w.night.start({ until: '08:00' })).reason, /nothing to do/);
  assert.equal(w.awake, null);
  assert.equal(nextTime('23:30', w.at) - w.at, 24 * 60 * MIN);
});

test('before the night: every risk is named, with what can be done', async () => {
  const now = new Date(2026, 11, 16, 23, 0).getTime();
  const state = { tasks: [{ id: 'a', title: 'Fix the game' }], running: ['a'], queue: ['b'], queuePaused: false, folderLock: { ok: true }, preferences: { commandsWithoutAsking: true } };
  const good = nightChecks({ state, now, until: '08:00', onBattery: false, free: 80e9, telegram: true, updates: { pausedUntil: now + 12 * 60 * MIN, wantsRestart: false } });
  assert.deepEqual(good.filter((c) => !c.ok), []);
  assert.equal(good[0].text, 'Qwen works on "Fix the game", and 1 task waits in line.');
  const bad = nightChecks({ state: { ...state, running: [], queue: [], preferences: { computerUse: true } }, now, until: '08:00', onBattery: true, free: 3e9, telegram: false, updates: { pausedUntil: now + 60 * MIN, wantsRestart: false } });
  assert.deepEqual(bad.map((c) => [c.id, c.ok, c.fix]), [['work', false, null], ['ask', false, 'ask'], ['power', false, null], ['updates', false, 'updates'], ['disk', false, null], ['computer', false, 'computer'], ['telegram', false, null]]);
  const updates = await readUpdates({ execFile: (f, a, o, cb) => (a[1].includes('UX') ? cb(null, '    PauseUpdatesExpiryTime    REG_SZ    2026-12-16T19:00:13Z\r\n') : cb(new Error('no key'))) });
  assert.deepEqual(updates, { pausedUntil: Date.parse('2026-12-16T19:00:13Z'), wantsRestart: false });
});
