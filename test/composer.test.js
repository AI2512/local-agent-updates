// composer.test.js — which face the Send button shows and what the empty
// state offers, without DOM. One ink button on the screen (DESIGN.md).
import test from 'node:test';
import assert from 'node:assert/strict';

import { composerMode, taskIsRunning } from '../src/ui/composer.js';

// ------------------------------------------------- composer mode

test('Send while nothing runs and the empty state is gone', () => {
  const mode = composerMode({ running: false, waitingApproval: false, emptyVisible: false });
  assert.deepEqual(mode, { mode: 'send', ink: true });
});

test('Send is tonal while the empty state is shown', () => {
  // The empty state has its own ink action, so Send must not be the second.
  const mode = composerMode({ running: false, waitingApproval: false, emptyVisible: true });
  assert.deepEqual(mode, { mode: 'send', ink: false });
});

test('a running task turns the button into Stop', () => {
  const mode = composerMode({ running: true, waitingApproval: false, emptyVisible: false });
  assert.deepEqual(mode, { mode: 'stop', ink: true });
});

test('Stop is tonal while an approval card waits', () => {
  // Accept or Run once on the card is the one ink action.
  const mode = composerMode({ running: true, waitingApproval: true, emptyVisible: false });
  assert.deepEqual(mode, { mode: 'stop', ink: false });
});

// ------------------------------------------------- taskIsRunning

const snap = (over) => ({ running: false, ended: false, ...over });

test('the store flag decides while the store knows the task', () => {
  assert.equal(taskIsRunning(snap({ running: true }), [], 't1'), true);
  assert.equal(taskIsRunning(snap({ ended: true }), ['t1'], 't1'), false);
});

test('the controller list is the fallback after a restart', () => {
  // The store has not seen task-start, but the controller lists the task.
  assert.equal(taskIsRunning(snap(), ['t1'], 't1'), true);
  assert.equal(taskIsRunning(snap(), ['t2'], 't1'), false);
});

test('a stale controller list does not keep Stop after task-end', () => {
  // task-end arrived in the store; the controller has not refreshed yet.
  assert.equal(taskIsRunning(snap({ ended: true }), ['t1'], 't1'), false);
});

test('no selected task is never running', () => {
  assert.equal(taskIsRunning(snap({ running: true }), ['t1'], null), false);
});