// sidebar.test.js — the left column on the fake DOM: the folder and task
// rows, and the Add folder dialog with its options and its note.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createSidebar } from '../src/ui/sidebar.js';

installDom();

const ids = new Map();
function byId(id) {
  if (!ids.has(id)) ids.set(id, new FakeElement('div'));
  return ids.get(id);
}
const docListeners = {};
// The runner may share one process between test files and a later file
// installs its own document, so the patches go on whatever document is
// current when makeSidebar runs, not only on the one installed here.
function patchDocument() {
  globalThis.document.getElementById = (id) => byId(id);
  globalThis.document.addEventListener = (type, fn) => {
    if (!docListeners[type]) docListeners[type] = [];
    docListeners[type].push(fn);
  };
  globalThis.document.removeEventListener = (type, fn) => {
    docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
  };
}
patchDocument();
function pressKey(key) {
  for (const fn of (docListeners.keydown || []).slice()) fn({ key });
}

FakeElement.prototype.focus = function focus() {
  globalThis.document.activeElement = this;
};

function inputsOfType(root, type) {
  const out = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child instanceof FakeElement) {
        if (child.type === type) out.push(child);
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

function makeSidebar(overrides = {}) {
  ids.clear();
  patchDocument();
  const calls = { selectFolder: [], selectTask: [], refresh: 0, addFolder: [] };
  const agent = {
    pickFolder: async () => ({ path: 'D:\\code\\proj' }),
    addFolder: async (options) => {
      calls.addFolder.push(options);
      return { ok: true, folder: { id: 'f1' } };
    },
    getState: async () => ({ folders: [{ id: 'f1', path: 'D:\\code\\proj', name: 'proj' }] }),
    ...overrides.agent,
  };
  const sidebar = createSidebar({
    agent,
    onSelectFolder: (id) => calls.selectFolder.push(id),
    onSelectTask: (id) => calls.selectTask.push(id),
    refresh: async () => { calls.refresh++; },
    ...overrides,
  });
  // The backdrop starts hidden, as it does in index.html.
  byId('dialog-backdrop').hidden = true;
  return { sidebar, calls, backdrop: byId('dialog-backdrop'), sideScroll: byId('side-scroll'), sideFoot: byId('side-foot') };
}

const STATE = {
  folders: [
    { id: 'f1', path: 'D:\\code\\proj', name: 'proj', access: 'edit', autoRun: true },
    { id: 'f2', path: 'D:\\code\\other', name: 'other', access: 'read', autoRun: false },
  ],
  tasks: [
    { id: 't1', folderId: 'f1', title: 'Fix the bug', status: 'done' },
    { id: 't2', folderId: 'f1', title: 'Add tests', status: 'running' },
    { id: 't3', folderId: 'f2', title: 'Elsewhere', status: 'done' },
  ],
  running: ['t2'],
};

test('the sidebar lists folders and the tasks of the selected folder', () => {
  const { sidebar, sideScroll, calls } = makeSidebar();
  sidebar.render(STATE, 'f1', 't1');
  const rows = findAll(sideScroll, 'side-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].textContent.includes('proj'), true);
  assert.equal(rows[0].classList.contains('selected'), true);
  const taskRows = findAll(sideScroll, 'side-task-row');
  assert.equal(taskRows.length, 2, 'only the tasks of the selected folder');
  taskRows[1].click();
  assert.deepEqual(calls.selectTask, ['t2']);
  rows[1].click();
  assert.deepEqual(calls.selectFolder, ['f2']);
});

test('the Add folder button opens the dialog with the picked path', async () => {
  const { sidebar, sideFoot, backdrop } = makeSidebar();
  const addBtn = sideFoot.children[0];
  addBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(backdrop.hidden, false);
  const dialog = findAll(backdrop, 'dialog')[0];
  assert.ok(dialog);
  assert.equal(findAll(backdrop, 'dialog-title')[0].textContent, 'Add folder');
  assert.equal(findAll(backdrop, 'dialog-path')[0].textContent, 'D:\\code\\proj');
  const radios = inputsOfType(backdrop, 'radio');
  assert.equal(radios.length, 2);
  assert.equal(radios[0].value, 'read');
  assert.equal(radios[1].value, 'edit');
  assert.equal(radios[1].checked, true, 'Read and edit is the default');
});

test('the dialog names the switch and carries its warning note', async () => {
  const { sidebar, sideFoot, backdrop } = makeSidebar();
  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const checkRow = findAll(backdrop, 'check-row')[0];
  assert.equal(checkRow.textContent, 'Run safe commands without asking');
  const check = inputsOfType(backdrop, 'checkbox')[0];
  assert.equal(check.checked, true, 'on by default');
  const note = findAll(backdrop, 'dialog-note')[0];
  assert.equal(
    note.textContent,
    "Turn this off for projects you downloaded and don't trust. The lock stops accidents, not harmful code."
  );
});

test('Add folder sends the chosen options, closes, refreshes and selects', async () => {
  const { sidebar, sideFoot, backdrop, calls } = makeSidebar();
  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const radios = inputsOfType(backdrop, 'radio');
  radios[0].checked = true; // Read only
  radios[1].checked = false;
  const check = inputsOfType(backdrop, 'checkbox')[0];
  check.checked = false;
  const addBtn = findAll(backdrop, 'btn')[1];
  addBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.addFolder, [{ access: 'read', autoRun: false, review: true }]);
  assert.equal(backdrop.hidden, true);
  assert.equal(calls.refresh, 1);
  assert.deepEqual(calls.selectFolder, ['f1']);
});

test('Cancel and Escape close the dialog without adding', async () => {
  const { sidebar, sideFoot, backdrop, calls } = makeSidebar();
  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  findAll(backdrop, 'btn')[0].click(); // Cancel
  assert.equal(backdrop.hidden, true);

  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pressKey('Escape');
  assert.equal(backdrop.hidden, true);
  assert.equal(calls.addFolder.length, 0);
});

test('a refused add stays in the dialog and shows the reason', async () => {
  const { sidebar, sideFoot, backdrop, calls } = makeSidebar({
    agent: {
      pickFolder: async () => ({ path: 'D:\\code\\proj' }),
      addFolder: async (options) => {
        calls.addFolder.push(options);
        return { ok: false, reason: 'That folder is inside the Windows folder.' };
      },
      getState: async () => ({ folders: [] }),
    },
  });
  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  findAll(backdrop, 'btn')[1].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const error = findAll(backdrop, 'dialog-error')[0];
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /Windows folder/);
  assert.equal(backdrop.hidden, false, 'the dialog stays open');
});

test('a cancelled picker opens nothing', async () => {
  const { sidebar, sideFoot, backdrop } = makeSidebar({
    agent: { pickFolder: async () => null },
  });
  sideFoot.children[0].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(backdrop.hidden, true);
});