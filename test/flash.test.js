// flash.test.js — the taskbar flash sync. The window can be closed while the
// state is being read, so the sync checks the window again after the wait
// instead of calling flashFrame on a destroyed window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlashSync } from '../src/main/flash.js';

function makeWindow({ focused = false } = {}) {
  const flashes = [];
  let destroyed = false;
  return {
    flashes,
    isDestroyed: () => destroyed,
    isFocused: () => focused,
    flashFrame: (on) => { flashes.push(on); },
    destroy: () => { destroyed = true; },
  };
}

function syncFor(getWindow, controller) {
  return createFlashSync({ getWindow, getController: () => controller });
}

test('an approval waiting and the window not in front flashes', async () => {
  const window = makeWindow();
  const controller = { getState: async () => ({ approvals: [{ approvalId: 'a1' }] }) };
  await syncFor(() => window, controller)();
  assert.deepEqual(window.flashes, [true]);
});

test('no approval waiting stops the flash', async () => {
  const window = makeWindow();
  const controller = { getState: async () => ({ approvals: [] }) };
  await syncFor(() => window, controller)();
  assert.deepEqual(window.flashes, [false]);
});

test('a window in front does not flash even with an approval waiting', async () => {
  const window = makeWindow({ focused: true });
  const controller = { getState: async () => ({ approvals: [{ approvalId: 'a1' }] }) };
  await syncFor(() => window, controller)();
  // The window is in front, so the flash stops instead of starting.
  assert.deepEqual(window.flashes, [false]);
});

test('the window closed while the state is read does not crash the sync', async () => {
  const window = makeWindow();
  const controller = {
    getState: async () => {
      // The window is closed while the state is on its way back.
      window.destroy();
      return { approvals: [{ approvalId: 'a1' }] };
    },
  };
  await syncFor(() => window, controller)(); // must not throw
  assert.deepEqual(window.flashes, []);
});

test('a window opened while the state is read is the one that flashes', async () => {
  const oldWindow = makeWindow();
  const newWindow = makeWindow();
  let current = oldWindow;
  const controller = {
    getState: async () => {
      current = newWindow;
      oldWindow.destroy();
      return { approvals: [{ approvalId: 'a1' }] };
    },
  };
  await syncFor(() => current, controller)();
  assert.deepEqual(oldWindow.flashes, []);
  assert.deepEqual(newWindow.flashes, [true]);
});

test('a destroyed window is not read at all', async () => {
  const window = makeWindow();
  window.destroy();
  let read = false;
  const controller = {
    getState: async () => { read = true; return { approvals: [] }; },
  };
  await syncFor(() => window, controller)();
  assert.equal(read, false);
  assert.deepEqual(window.flashes, []);
});

test('a state that cannot be read leaves the flash alone', async () => {
  const window = makeWindow();
  const controller = { getState: async () => { throw new Error('boom'); } };
  await syncFor(() => window, controller)();
  assert.deepEqual(window.flashes, []);
});

test('no window yet leaves the flash alone', async () => {
  let read = false;
  const controller = {
    getState: async () => { read = true; return { approvals: [] }; },
  };
  await syncFor(() => null, controller)();
  assert.equal(read, false);
});

test('no controller yet leaves the flash alone', async () => {
  const window = makeWindow();
  await syncFor(() => window, null)();
  assert.deepEqual(window.flashes, []);
});