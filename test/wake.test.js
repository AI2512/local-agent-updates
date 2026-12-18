// wake.test.js — Qwen4 waking up: the line above the message box and the reason
// when he does not start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWake, failedText } from '../src/ui/wake.js';
import { wakeText } from '../src/ui/activity-view.js';
import { failureIn, lastModelStart } from '../src/main/model-log.js';

function clocked(saved = null) {
  const c = { at: 1000000, store: new Map(saved ? [['wake-ms', saved]] : []) };
  c.wake = createWake({ now: () => c.at, memory: { getItem: (k) => c.store.get(k) ?? null, setItem: (k, v) => c.store.set(k, v) } });
  return c;
}

test('pressed, loading, ready: the bar goes up, never reaches the end early, and the time is remembered', () => {
  const c = clocked();
  c.wake.see('offline', null);
  assert.equal(c.wake.view(), null);
  c.wake.press();
  c.wake.see('offline', null);
  assert.equal(c.wake.view().phase, 'waking');
  let last = -1;
  for (let i = 0; i < 60; i++) {
    c.at += 1000;
    c.wake.see('loading', null);
    const { share } = c.wake.view();
    assert.ok(share > last && share < 1, `share ${share} after ${last}`);
    last = share;
  }
  c.wake.see('ready', null);
  assert.deepEqual(c.wake.view(), { phase: 'ready' });
  assert.equal(c.store.get('wake-ms'), '60000');
  c.at += 5000;
  assert.equal(c.wake.view(), null);
});

test('a model that was already running when the window opened shows nothing', () => {
  const c = clocked();
  c.wake.see('ready', null);
  assert.equal(c.wake.view(), null);
});

test('the window opens while the model loads: the time counts from its real start', () => {
  const c = clocked('20000');
  c.wake.see('loading', { startedAt: c.at - 10000, tries: 0, failure: null, retrying: false });
  assert.equal(c.wake.view().share, 0.5);
});

test('a failed start says why and that it tries again; the next try goes on', () => {
  const c = clocked();
  c.wake.see('offline', null);
  c.wake.press();
  const start = { startedAt: c.at + 500, tries: 1, failure: 'The graphics card ran out of memory.', retrying: true };
  c.at += 7000;
  c.wake.see('offline', start);
  const view = c.wake.view();
  assert.equal(view.phase, 'failed');
  assert.equal(c.wake.isWaking(), true, 'it is watched closely while it tries again');
  assert.equal(wakeText(view).label, 'Qwen4 did not start. The graphics card ran out of memory. It tries again by itself (try 2 of 10).');
  c.at += 31000;
  c.wake.see('loading', { ...start, tries: 2, failure: null });
  assert.equal(c.wake.view().phase, 'waking');
});

test('an old failure does not count against a new press, and a start that never comes ends', () => {
  const c = clocked();
  c.wake.see('ready', null);
  c.wake.see('offline', null);
  c.wake.press();
  c.wake.see('offline', { startedAt: c.at - 60000, tries: 0, failure: 'old', retrying: false });
  assert.equal(c.wake.view().phase, 'waking');
  c.at += 9000;
  c.wake.see('offline', null);
  assert.equal(c.wake.view(), null);
  assert.match(failedText({ reason: 'x.', retrying: false, tries: 0 }), /Press Start Qwen4/);
});

test('the log tells what went wrong', () => {
  assert.match(failureIn('0.06.219.566 E CUDA error: out of memory\n0.06.2 E   current device: 0\n'), /ran out of memory/);
  assert.match(failureIn('\x1b[34m0.1\x1b[0m \x1b[31mE \x1b[0msrv  something broke\n'), /stopped with an error: srv {2}something broke/);
  assert.equal(failureIn('0.20.0 I srv  server is listening\n0.21 I ok\n'), null);
  // An error long ago in a log that went on is not how it ended.
  assert.equal(failureIn(`0.1 E odd\n${'0.2 I fine\n'.repeat(20)}`), null);
});

test('the newest try in the logs folder counts, and nothing old', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'model-log-'));
  const starter = path.join(dir, 'Start.bat');
  assert.equal(await lastModelStart(starter), null);
  await fs.mkdir(path.join(dir, 'logs'));
  await fs.writeFile(path.join(dir, 'logs', 'qwen4-run0.log'), '0.1 E CUDA error: out of memory\n');
  await fs.writeFile(path.join(dir, 'logs', 'qwen4-run10.log'), '0.1 I loading\n');
  await fs.writeFile(path.join(dir, 'logs', 'other.txt'), 'E no');
  const now = await lastModelStart(starter);
  assert.equal(now.tries, 10);
  assert.equal(now.failure, null);
  await fs.rm(path.join(dir, 'logs', 'qwen4-run10.log'));
  const failed = await lastModelStart(starter);
  assert.equal(failed.retrying, true);
  assert.match(failed.failure, /out of memory/);
  assert.equal((await lastModelStart(starter, Date.now() + 60000)).retrying, false);
  assert.equal(await lastModelStart(starter, Date.now() + 3600000), null);
});
