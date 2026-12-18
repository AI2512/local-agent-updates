// topbar.test.js — the top bar: the folder name and its access pill, the
// "Waiting for you" pill while an approval waits, the model status with its
// Start button and the settings banner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll } from './helpers/fake-dom.js';
import { createTopbar } from '../src/ui/topbar.js';

installDom();

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeTopbar(state, sel) {
  const selection = sel || { folderId: 'f1', taskId: null };
  const notices = [];
  let renders = 0;
  const ctx = {
    getState: () => state,
    getSelectedFolderId: () => selection.folderId,
    getSelectedTaskId: () => selection.taskId,
    setNoticeError: (reason) => notices.push(reason),
    render: () => { renders++; },
  };
  const agent = { startModel: async () => ({ ok: true }) };
  const els = {
    topbarFolder: document.getElementById('topbar-folder'),
    topbarAccess: document.getElementById('topbar-access'),
    modelStatus: document.getElementById('model-status'),
    panelToggle: document.getElementById('panel-toggle'),
    settingsBanner: document.getElementById('settings-banner'),
  };
  const topbar = createTopbar({ els, agent, ctx });
  return { topbar, els, agent, selection, notices, renders: () => renders };
}

const baseState = {
  folders: [{ id: 'f1', name: 'proj', access: 'edit' }],
  approvals: [],
  model: 'ready',
  settings: { ok: true },
};

test('the folder name, its access pill and the ready model', () => {
  const m = makeTopbar(baseState);
  m.topbar.renderTopbar();
  assert.equal(m.els.topbarFolder.textContent, 'proj');
  assert.equal(m.els.topbarAccess.textContent, 'Read and edit');
  assert.ok(m.els.modelStatus.textContent.includes('Qwen4 is ready'));
  assert.equal(m.els.panelToggle.hidden, true);
  assert.equal(m.els.settingsBanner.hidden, true);
});

test('a read folder says Read only and no folder says Nekuro', () => {
  const state = {
    ...baseState,
    folders: [{ id: 'f1', name: 'proj', access: 'read' }],
  };
  const m = makeTopbar(state);
  m.topbar.renderTopbar();
  assert.equal(m.els.topbarAccess.textContent, 'Read only');
  m.selection.folderId = null;
  m.topbar.renderTopbar();
  assert.equal(m.els.topbarFolder.textContent, 'Nekuro');
  assert.equal(m.els.topbarAccess.textContent, '');
});

test('an approval waiting shows the "Waiting for you" pill', () => {
  const state = { ...baseState, approvals: [{ approvalId: 'a1', taskId: 't1' }] };
  const m = makeTopbar(state);
  m.topbar.renderTopbar();
  assert.ok(m.els.topbarAccess.textContent.includes('Read and edit'));
  assert.ok(m.els.topbarAccess.textContent.includes('Waiting for you'));
});

test('the model states each say what is happening', () => {
  const m = makeTopbar({ ...baseState, model: 'loading' });
  m.topbar.renderTopbar();
  assert.ok(m.els.modelStatus.textContent.includes('Qwen4 is loading. This takes about 30 seconds.'));
  assert.equal(findAll(m.els.modelStatus, 'btn').length, 0, 'loading has no button');
  const offline = makeTopbar({ ...baseState, model: 'offline' });
  offline.topbar.renderTopbar();
  assert.ok(offline.els.modelStatus.textContent.includes("Qwen4 isn't running."));
  assert.equal(findAll(offline.els.modelStatus, 'btn').length, 1);
});

test('Start Qwen4 starts the model and a failed start shows the reason', async () => {
  const m = makeTopbar({ ...baseState, model: 'offline' });
  m.topbar.renderTopbar();
  const start = findAll(m.els.modelStatus, 'btn')[0];
  assert.equal(start.textContent, 'Start Qwen4');

  m.agent.startModel = async () => ({ ok: false, reason: 'The server did not answer.' });
  start.click();
  await flush();
  assert.deepEqual(m.notices, ['The server did not answer.']);
  assert.ok(m.renders() >= 1);

  m.agent.startModel = async () => ({ ok: true });
  start.click();
  await flush();
  assert.equal(m.notices.length, 1, 'a good start adds no notice');
});

test('the settings banner shows the reason when settings are broken', () => {
  const state = { ...baseState, settings: { ok: false, reason: 'config/settings.json is missing.' } };
  const m = makeTopbar(state);
  m.topbar.renderTopbar();
  assert.equal(m.els.settingsBanner.hidden, false);
  assert.equal(m.els.settingsBanner.textContent, 'config/settings.json is missing.');
});

test('a selected task shows the changes toggle', () => {
  const m = makeTopbar(baseState, { folderId: 'f1', taskId: 't1' });
  m.topbar.renderTopbar();
  assert.equal(m.els.panelToggle.hidden, false);
});

test('no Start button while the starter tries again by itself', () => {
  const m = makeTopbar({ ...baseState, model: 'offline', modelStart: { tries: 0, failure: 'x', retrying: true } });
  m.topbar.renderTopbar();
  assert.match(m.els.modelStatus.textContent, /starts again by itself/);
  assert.equal(findAll(m.els.modelStatus, 'btn').length, 0);
  const given = makeTopbar({ ...baseState, model: 'offline', modelStart: { tries: 10, failure: 'x', retrying: false } });
  given.topbar.renderTopbar();
  assert.equal(findAll(given.els.modelStatus, 'btn').length, 1);
});
