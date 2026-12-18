// composer-panel.test.js — the message box: what Send does in every state.
// A message with nowhere to go stays in the box; a new task seeds the store
// and re-applies task-start; a refused send or createTask keeps the message
// and shows the reason; the button is Stop while the task runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/fake-dom.js';
import { createComposerPanel } from '../src/ui/composer-panel.js';

installDom();

function makePanel(overrides) {
  const ctx = {
    running: false,
    folderId: null,
    taskId: null,
    openTaskData: null,
    state: { approvals: [] },
    notice: null,
    follow: [],
    renders: 0,
    isRunning: () => ctx.running,
    getState: () => ctx.state,
    getSelectedFolderId: () => ctx.folderId,
    getSelectedTaskId: () => ctx.taskId,
    getOpenTaskData: () => ctx.openTaskData,
    getLastSnapshot: () => ({ items: [] }),
    setTaskId: (id) => { ctx.taskId = id; },
    setOpenTaskData: (data) => { ctx.openTaskData = data; },
    setNoticeError: (reason) => { ctx.notice = reason; },
    setFollow: (value) => { ctx.follow.push(value); },
    getEffort: () => ctx.effort || 'xhigh',
    render: () => { ctx.renders++; },
  };
  const conversation = {
    calls: [],
    loadTask: (task, changes) => conversation.calls.push({ type: 'loadTask', task, changes }),
    apply: (event) => conversation.calls.push({ type: 'apply', event }),
    showTask: (taskId) => conversation.calls.push({ type: 'showTask', taskId }),
  };
  const agent = {
    createTask: async () => ({ ok: true, taskId: 't1' }),
    openTask: async (id) => ({ ok: true, task: { id, folderId: 'f1', data: { messages: [] } }, changes: [] }),
    send: async () => ({ ok: true }),
    ...(overrides && overrides.agent),
  };
  const els = {
    input: document.getElementById('composer-input'),
    hint: document.getElementById('composer-hint'),
    sendBtn: document.getElementById('send-btn'),
    attachments: document.getElementById('composer-attachments'),
  };
  const panel = createComposerPanel({ els, agent, conversation, ctx });
  return { panel, ctx, conversation, agent, els };
}

const loadCalls = (conversation) => conversation.calls.filter((c) => c.type === 'loadTask');
const applyCalls = (conversation) => conversation.calls.filter((c) => c.type === 'apply');

test('an empty message does nothing', async () => {
  const m = makePanel();
  m.els.input.value = '   ';
  await m.panel.submit();
  assert.equal(m.ctx.notice, null);
  assert.equal(m.ctx.renders, 0);
});

test('a message to the running task goes to him, and the conversation is not drawn again', async () => {
  const m = makePanel();
  m.ctx.running = true;
  m.ctx.folderId = 'f1';
  m.ctx.taskId = 't1';
  m.agent.send = async (...args) => { m.sent = args; return { ok: true, taskId: 't1', waiting: true }; };
  m.els.input.value = 'use the other camera';
  assert.equal(m.panel.mode(), 'send');
  await m.panel.submit();
  assert.deepEqual(m.sent.slice(0, 2), ['t1', 'use the other camera']);
  assert.equal(m.els.input.value, '');
  assert.equal(m.panel.mode(), 'stop');
  assert.equal(m.conversation.calls.length, 0, 'the message comes as an event');
});

test('a message while another task runs waits in line with its task', async () => {
  const m = makePanel();
  m.ctx.folderId = 'f1';
  m.agent.createTask = async () => ({ ok: true, taskId: 't2', queued: 1 });
  m.agent.openTask = async () => ({ ok: true, task: { id: 't2', data: {} }, changes: [], waiting: [{ id: 'line-0', text: 'later' }] });
  m.ctx.refresh = async () => { m.refreshed = true; };
  m.els.input.value = 'later';
  await m.panel.submit();
  assert.equal(m.ctx.taskId, 't2');
  assert.deepEqual(m.conversation.calls.map((c) => c.type), ['showTask', 'loadTask'], 'no task-start: it does not run yet');
  assert.equal(m.refreshed, true);
  assert.equal(m.els.input.value, '');
});

test('no folder and no task keeps the message and says why', async () => {
  const m = makePanel();
  m.els.input.value = 'fix it';
  await m.panel.submit();
  assert.equal(m.ctx.notice, 'Pick a folder first. The agent works only in folders you allow.');
  assert.equal(m.els.input.value, 'fix it', 'the message stays in the box');
  assert.equal(m.ctx.renders, 1);
});

test('sending in a folder creates the task and seeds the store', async () => {
  const m = makePanel();
  m.ctx.folderId = 'f1';
  m.els.input.value = 'fix it';
  await m.panel.submit();
  assert.equal(m.ctx.taskId, 't1');
  assert.deepEqual(m.ctx.follow, [true]);
  const shown = m.conversation.calls.filter((c) => c.type === 'showTask');
  assert.deepEqual(shown, [{ type: 'showTask', taskId: 't1' }], 'the new task is shown before it is seeded');
  const loaded = loadCalls(m.conversation);
  assert.equal(loaded.length, 1);
  assert.deepEqual(loaded[0].task.data.messages, [{ role: 'user', content: 'fix it' }]);
  const applied = applyCalls(m.conversation);
  assert.equal(applied.length, 1);
  assert.deepEqual(applied[0].event, { type: 'task-start', taskId: 't1' });
  assert.equal(m.ctx.renders, 1);
});

test('a refused createTask keeps the message and shows the reason', async () => {
  const m = makePanel({
    agent: { createTask: async () => ({ ok: false, reason: "Qwen4 isn't running." }) },
  });
  m.ctx.folderId = 'f1';
  m.els.input.value = 'fix it';
  await m.panel.submit();
  assert.equal(m.ctx.notice, "Qwen4 isn't running.");
  assert.equal(m.ctx.taskId, null, 'no empty task is created');
  assert.equal(m.els.input.value, 'fix it', 'the message stays in the box');
  assert.equal(loadCalls(m.conversation).length, 0);
  assert.equal(applyCalls(m.conversation).length, 0);
  assert.equal(m.ctx.renders, 1);
});

test('sending in a task sends the message and seeds the store', async () => {
  const m = makePanel({
    agent: {
      openTask: async (id) => ({
        ok: true,
        task: { id, folderId: 'f1', data: { messages: [{ role: 'user', content: 'old' }] } },
        changes: [],
      }),
    },
  });
  m.ctx.taskId = 't1';
  m.els.input.value = 'next';
  let sent = null;
  m.agent.send = async (taskId, text) => { sent = [taskId, text]; return { ok: true }; };
  await m.panel.submit();
  assert.deepEqual(sent, ['t1', 'next']);
  assert.equal(m.els.input.value, '');
  const loaded = loadCalls(m.conversation);
  assert.deepEqual(loaded[0].task.data.messages, [
    { role: 'user', content: 'old' },
    { role: 'user', content: 'next' },
  ]);
  assert.equal(applyCalls(m.conversation)[0].event.type, 'task-start');
});

test('the message is not added twice when the run already saved it', async () => {
  const m = makePanel({
    agent: {
      openTask: async (id) => ({
        ok: true,
        task: { id, folderId: 'f1', data: { messages: [{ role: 'user', content: 'next' }] } },
        changes: [],
      }),
    },
  });
  m.ctx.taskId = 't1';
  m.els.input.value = 'next';
  await m.panel.submit();
  const loaded = loadCalls(m.conversation);
  assert.equal(loaded[0].task.data.messages.length, 1);
});

test('a send that fails shows the reason and seeds nothing', async () => {
  const m = makePanel({
    agent: { send: async () => ({ ok: false, reason: 'Lost connection to Qwen4.' }) },
  });
  m.ctx.taskId = 't1';
  m.els.input.value = 'next';
  await m.panel.submit();
  assert.equal(m.ctx.notice, 'Lost connection to Qwen4.');
  assert.equal(m.els.input.value, 'next', 'the message stays in the box');
  assert.equal(loadCalls(m.conversation).length, 0);
  assert.equal(m.ctx.renders, 1);
});

test('the button is Stop while the task runs and Send otherwise', () => {
  const m = makePanel();
  m.els.input.value = '';
  m.panel.renderComposer();
  assert.equal(m.els.sendBtn.getAttribute('aria-label'), 'Send');
  assert.ok(!m.els.sendBtn.classList.contains('stop'));

  m.ctx.running = true;
  m.panel.renderComposer();
  assert.equal(m.els.sendBtn.getAttribute('aria-label'), 'Stop');
  assert.ok(m.els.sendBtn.classList.contains('stop'));
  assert.ok(m.els.sendBtn.classList.contains('stop-ink'), 'Stop is ink when nothing else waits');

  // An approval card waits, so Accept is the ink action and Stop is not.
  m.ctx.taskId = 't1';
  m.ctx.state = { approvals: [{ approvalId: 'a1', taskId: 't1' }] };
  m.panel.renderComposer();
  assert.ok(!m.els.sendBtn.classList.contains('stop-ink'));
});

test('the placeholder and the hint follow the selection', () => {
  const m = makePanel();
  m.panel.renderComposer();
  assert.equal(m.els.input.placeholder, 'Pick a folder to begin');
  assert.equal(m.els.hint.textContent, 'Enter sends · Shift+Enter adds a line · Esc stops');
  m.ctx.folderId = 'f1';
  m.panel.renderComposer();
  assert.equal(m.els.input.placeholder, 'Describe the task…');
});