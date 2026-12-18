// panels.test.js — the empty state of the conversation, on the fake DOM.
// Before a folder is chosen the empty state must say so (and Enter must not
// silently do nothing — that part is app.js); with folders already in the
// list it points at the sidebar instead of offering a second ink button; and
// it rebuilds when the selection changes instead of keeping a stale one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createPanels } from '../src/ui/panels.js';

installDom();

function makePanels() {
  const conversationEl = new FakeElement('div');
  const calls = [];
  const panels = createPanels({
    planEl: new FakeElement('div'),
    noticesEl: new FakeElement('div'),
    conversationEl,
    onResume() { calls.push('resume'); },
    onAddFolder() { calls.push('add'); },
    onDismissError() { calls.push('dismiss'); },
    onFocusComposer() { calls.push('focus'); },
    onRemoveFolder(id) { calls.push(`remove:${id}`); },
  });
  return { panels, conversationEl, calls };
}

const emptySnapshot = {
  items: [],
  epoch: 0,
  plan: null,
  running: false,
  ended: false,
  memory: { used: null, shortened: false },
  changes: [],
  lastEnd: null,
};

test('the step limit asks to continue', () => {
  const noticesEl = new FakeElement('div');
  const localCalls = [];
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() { localCalls.push('resume'); },
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() {},
    onRemoveFolder() {},
  });
  p.renderNotices({ ...emptySnapshot, lastEnd: { reason: 'limit' } }, null);
  const text = findAll(noticesEl, 'notice-text')[0].textContent;
  assert.equal(text, 'The agent has taken 60 steps. Let it continue?');
  assert.equal(findAll(noticesEl, 'notice-butter').length, 1);
  const cont = findAll(noticesEl, 'btn')[0];
  assert.match(cont.textContent, /Continue/);
  cont.click();
  assert.deepEqual(localCalls, ['resume']);
});

test('a lost connection says the changes are saved and offers Try again', () => {
  const noticesEl = new FakeElement('div');
  const localCalls = [];
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() { localCalls.push('resume'); },
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() {},
    onRemoveFolder() {},
  });
  p.renderNotices({
    ...emptySnapshot,
    lastEnd: { reason: 'error', detail: 'The connection to the model was lost before the reply was finished.', connectionLost: true },
  }, null);
  const text = findAll(noticesEl, 'notice-text')[0].textContent;
  assert.equal(text, 'Lost connection to Qwen4. Changes you accepted are saved.');
  const again = findAll(noticesEl, 'btn')[0];
  assert.match(again.textContent, /Try again/);
  again.click();
  assert.deepEqual(localCalls, ['resume']);
});

test('an error without a lost connection keeps the detail', () => {
  const noticesEl = new FakeElement('div');
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() {},
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() {},
    onRemoveFolder() {},
  });
  p.renderNotices({ ...emptySnapshot, lastEnd: { reason: 'error', detail: 'The same tool failed 5 times.' } }, null);
  assert.match(findAll(noticesEl, 'notice-text')[0].textContent, /The task ended with an error\. The same tool failed 5 times\./);
  assert.equal(findAll(noticesEl, 'btn').length, 0);
});

test('a stop says "Stopped." and points at the message box', () => {
  const noticesEl = new FakeElement('div');
  const localCalls = [];
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() {},
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() { localCalls.push('focus'); },
    onRemoveFolder() {},
  });
  p.renderNotices({ ...emptySnapshot, lastEnd: { reason: 'stopped' } }, null);
  assert.equal(findAll(noticesEl, 'notice-text')[0].textContent, 'Stopped.');
  const write = findAll(noticesEl, 'btn')[0];
  write.click();
  assert.deepEqual(localCalls, ['focus']);
});

test('a folder missing on disk is named with Remove from list', () => {
  const noticesEl = new FakeElement('div');
  const localCalls = [];
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() {},
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() {},
    onRemoveFolder(id) { localCalls.push(id); },
  });
  p.renderNotices(emptySnapshot, null, { missingFolders: [{ id: 'f1', path: 'D:\\demo' }] });
  const text = findAll(noticesEl, 'notice-text')[0].textContent;
  assert.equal(text, "D:\\demo can't be found. It may have been moved or the drive is disconnected.");
  const remove = findAll(noticesEl, 'btn')[0];
  assert.match(remove.textContent, /Remove from list/);
  remove.click();
  assert.deepEqual(localCalls, ['f1']);
});

test('the dismiss button keeps its name without drawing it', () => {
  const noticesEl = new FakeElement('div');
  const p = createPanels({
    planEl: new FakeElement('div'),
    noticesEl,
    conversationEl: new FakeElement('div'),
    onResume() {},
    onAddFolder() {},
    onDismissError() {},
    onFocusComposer() {},
    onRemoveFolder() {},
  });
  p.renderNotices(emptySnapshot, 'Something went wrong.');
  const close = findAll(noticesEl, 'icon-btn')[0];
  assert.ok(close);
  assert.equal(close.textContent, 'Dismiss');
  const label = findAll(close, 'visually-hidden')[0];
  assert.ok(label, 'the label is visually hidden');
  assert.equal(label.textContent, 'Dismiss');
  assert.ok(close.children.some((n) => n.tagName === 'svg'), 'the icon is drawn');
});