// app.test.js — the bootstrap on the fake DOM. Two states whose action is the
// message box: after the first folder is added the composer takes the focus
// ("Describe what you want done in {folder}."), and after Stop it takes it
// again ("Stopped.").
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll } from './helpers/fake-dom.js';

installDom();

// app.js polls the state on an interval; the test drives everything by hand.
globalThis.setInterval = () => 0;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeAgent() {
  const folders = [];
  let onEventCb = null;
  let running = false;
  const agent = {
    getState: async () => ({
      folders: folders.slice(),
      tasks: [],
      model: 'ready',
      settings: { ok: true },
      running: [],
      approvals: [],
    }),
    onEvent: (cb) => { onEventCb = cb; return () => { onEventCb = null; }; },
    pickFolder: async () => ({ path: 'D:\\code\\proj' }),
    addFolder: async () => {
      folders.push({ id: 'f1', path: 'D:\\code\\proj', name: 'proj', access: 'edit', autoRun: true });
      return { ok: true, folder: { id: 'f1' } };
    },
    createTask: async (folderId, text) => {
      agent.created = { folderId, text };
      running = true;
      return { ok: true, taskId: 't1' };
    },
    openTask: async (id) => ({ ok: true, task: { id, folderId: 'f1', data: { messages: [] } }, changes: [] }),
    send: async () => { running = true; return { ok: true }; },
    stop: async (id) => {
      if (!running) return { ok: false, reason: `The task ${id} is not running.` };
      running = false;
      if (onEventCb) onEventCb({ type: 'task-end', taskId: id, reason: 'stopped' });
      return { ok: true };
    },
    resume: async () => ({ ok: true }),
    decide: async () => ({ ok: true }),
    undoChange: async () => ({ ok: true }),
    undoTask: async () => ({ ok: true }),
    removeFolder: async () => ({ ok: true }),
    startModel: async () => ({ ok: true }),
    // The test uses this to say the controller no longer has the task, even
    // though the window still shows it as running.
    setRunning: (value) => { running = value; },
  };
  return agent;
}

const agent = makeAgent();
globalThis.window = { agent };

await import('../src/ui/app.js');

// app.js registered its elements in the document that was installed when this
// file was loaded. The runner may share one process between test files, and a
// later file installs its own document, so the reference is captured here.
const doc = globalThis.document;
const byId = (id) => doc.getElementById(id);

test('after adding the first folder the message box has the focus', async () => {
  const sideFoot = byId('side-foot');
  const addBtn = sideFoot.children[0];
  addBtn.click();
  await flush();

  const backdrop = byId('dialog-backdrop');
  assert.equal(backdrop.hidden, false);
  const add = findAll(backdrop, 'btn')[1];
  assert.equal(add.textContent, 'Add folder');
  add.click();
  await flush();
  await flush();

  assert.equal(backdrop.hidden, true);
  assert.equal(byId('topbar-folder').textContent, 'proj');
  assert.equal(globalThis.document.activeElement, byId('composer-input'));
});

test('after Stop the message box has the focus', async () => {
  const input = byId('composer-input');
  const sendBtn = byId('send-btn');
  input.value = 'fix the bug';
  sendBtn.click();
  await flush();
  await flush();

  // The run is going: the button is Stop.
  assert.equal(sendBtn.getAttribute('aria-label'), 'Stop');
  sendBtn.click();
  await flush();
  await flush();

  assert.equal(globalThis.document.activeElement, input);
  const notices = byId('notices');
  const texts = findAll(notices, 'notice-text').map((n) => n.textContent);
  assert.ok(texts.some((t) => /Stopped\./.test(t)), `a "Stopped." notice is shown, got ${JSON.stringify(texts)}`);
});

test('a stop that fails does not take the focus', async () => {
  const input = byId('composer-input');
  const sendBtn = byId('send-btn');
  input.value = 'another task';
  sendBtn.click();
  await flush();
  await flush();

  // The window shows the task as running, but the controller no longer has
  // it: the stop is refused.
  agent.setRunning(false);
  globalThis.document.activeElement = null;
  sendBtn.click();
  await flush();
  await flush();

  assert.equal(globalThis.document.activeElement, null);
  const texts = findAll(byId('notices'), 'notice-text').map((n) => n.textContent);
  assert.ok(texts.some((t) => /not running/.test(t)),
    `the reason is shown, got ${JSON.stringify(texts)}`);
});