// changes-view.test.js — the changes panel on the fake DOM: cards, status,
// the decision buttons, and the single confirmation of Undo all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createChangesView } from '../src/ui/changes-view.js';

installDom();

function makeChange(overrides = {}) {
  return {
    id: 'ch1',
    taskId: 't1',
    path: 'src/app.js',
    kind: 'edit',
    status: 'proposed',
    diff: {
      added: 1,
      removed: 1,
      hunks: [{ oldStart: 1, newStart: 1, lines: [
        { type: 'same', text: 'a' },
        { type: 'remove', text: 'b' },
        { type: 'add', text: 'c' },
      ] }],
    },
    ...overrides,
  };
}

function approvalFor(changeId) {
  return { approvalId: `ap-${changeId}`, request: { kind: 'change', change: { id: changeId } } };
}

function setup(changes, handlers = {}, options = {}) {
  const container = new FakeElement('div');
  const view = createChangesView(container, handlers);
  view.render(changes, { taskId: 't1', approvals: options.approvals || [] });
  return { container, view };
}

function buttonsByLabel(root) {
  const map = new Map();
  for (const node of findAll(root, 'btn')) map.set(node.textContent, node);
  return map;
}

test('an empty task says what the panel is for', () => {
  const { container } = setup([]);
  const empty = findAll(container, 'panel-empty')[0];
  assert.match(empty.textContent, /No changes yet/);
});

test('a proposed change with a waiting approval offers Accept and Reject', () => {
  const calls = [];
  const change = makeChange();
  const { container } = setup([change], {
    onDecide: (id, decision) => calls.push({ id, decision }),
  }, { approvals: [approvalFor(change.id)] });

  assert.match(findAll(container, 'change-title')[0].textContent, /src\/app\.js/);
  assert.equal(findAll(container, 'approval-add')[0].textContent, '+1');
  assert.equal(findAll(container, 'approval-remove')[0].textContent, '−1');
  assert.equal(findAll(container, 'pill-butter')[0].textContent, 'Waiting for you');
  const note = findAll(container, 'approval-note')[0];
  assert.ok(note instanceof FakeElement);

  findAll(container, 'btn')[0].click(); // Accept
  assert.deepEqual(calls[0], { id: 'ap-ch1', decision: { allowed: true } });

  note.value = 'Not yet.';
  findAll(container, 'btn')[1].click(); // Reject
  assert.deepEqual(calls[1], { id: 'ap-ch1', decision: { allowed: false, note: 'Not yet.' } });
});

test('a proposed change whose approval is gone shows no buttons', () => {
  const { container } = setup([makeChange()], {}, { approvals: [] });
  assert.equal(findAll(container, 'btn').length, 0, 'no decision buttons without an approval');
});

test('a saved change shows its status and Undo', () => {
  const calls = [];
  const { container } = setup([makeChange({ status: 'applied' })], {
    onUndo: (id) => calls.push(id),
  });
  assert.equal(findAll(container, 'pill-mint')[0].textContent, 'Saved');
  const undo = buttonsByLabel(container).get('Undo');
  assert.ok(undo);
  undo.click();
  assert.deepEqual(calls, ['ch1']);
});

test('a rejected change stays as a quiet note', () => {
  const { container } = setup([makeChange({ status: 'rejected' })]);
  assert.equal(findAll(container, 'change-card-muted').length, 1);
  assert.equal(findAll(container, 'pill-sand')[0].textContent, 'Rejected');
});

test('Undo all asks once and names the number of files', () => {
  const calls = [];
  const changes = [
    makeChange({ id: 'a', status: 'applied' }),
    makeChange({ id: 'b', path: 'src/other.js', status: 'applied' }),
    makeChange({ id: 'c', path: 'src/third.js', status: 'rejected' }),
  ];
  const { container } = setup(changes, { onUndoAll: (taskId) => calls.push(taskId) });

  const start = buttonsByLabel(container).get('Undo all changes of this task');
  assert.ok(start);
  start.click();

  // The question names the two files that would be undone.
  const confirm = findAll(container, 'panel-confirm-text')[0];
  assert.equal(confirm.textContent, 'Undo all 2 files?');
  const yes = buttonsByLabel(container).get('Undo all');
  const no = buttonsByLabel(container).get('Cancel');
  assert.ok(yes && no);

  // Cancel goes back to the button.
  no.click();
  assert.ok(buttonsByLabel(container).get('Undo all changes of this task'));
  assert.equal(calls.length, 0);

  // Asking again and confirming calls onUndoAll with the task id.
  buttonsByLabel(container).get('Undo all changes of this task').click();
  buttonsByLabel(container).get('Undo all').click();
  assert.deepEqual(calls, ['t1']);
});

test('a single applied file is named as one file', () => {
  const { container } = setup([makeChange({ status: 'applied' })]);
  buttonsByLabel(container).get('Undo all changes of this task').click();
  assert.equal(findAll(container, 'panel-confirm-text')[0].textContent, 'Undo all 1 file?');
});

test('the close button keeps its name without drawing it', () => {
  // The name is the accessible name of the button; only the icon is drawn, so
  // the label cannot overflow the 32px button out of the window.
  const { container } = setup([]);
  const close = findAll(container, 'icon-btn')[0];
  assert.ok(close);
  assert.equal(close.textContent, 'Close the changes panel');
  const label = findAll(close, 'visually-hidden')[0];
  assert.ok(label, 'the label is visually hidden');
  assert.equal(label.textContent, 'Close the changes panel');
  assert.ok(close.children.some((n) => n.tagName === 'svg'), 'the icon is drawn');
});