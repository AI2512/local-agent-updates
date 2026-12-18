// notify.test.js — which events become a Windows notification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotifier } from '../src/main/notify.js';

test('done, errors and questions are told once, not while the window is in front or the switch is off', async () => {
  const shown = [];
  const world = { front: false, on: true, opened: [] };
  const onEvent = createNotifier({ show: (n) => shown.push(n), inFront: () => world.front, enabled: () => world.on, getTitle: async () => 'Fix the game', openTask: (id) => world.opened.push(id) });
  await onEvent({ type: 'task-end', taskId: 'a', reason: 'done' });
  await onEvent({ type: 'approval', taskId: 'a', approvalId: 'x' });
  await onEvent({ type: 'approval', taskId: 'a', approvalId: 'x' });
  await onEvent({ type: 'task-end', taskId: 'a', reason: 'error', connectionLost: true });
  await onEvent({ type: 'task-end', taskId: 'a', reason: 'stopped' });
  await onEvent({ type: 'text', text: 'x' });
  world.front = true;
  await onEvent({ type: 'task-end', taskId: 'a', reason: 'done' });
  Object.assign(world, { front: false, on: false });
  await onEvent({ type: 'task-end', taskId: 'a', reason: 'done' });
  assert.deepEqual(shown.map((n) => [n.title, n.text]), [['Qwen is done', '"Fix the game"'], ['Qwen needs your OK', '"Fix the game"'], ['Qwen had to stop', '"Fix the game" lost the connection to Qwen4.']]);
  shown[0].onClick();
  assert.deepEqual(world.opened, ['a']);
});
