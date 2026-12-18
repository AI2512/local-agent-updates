// ui-in-place.test.js — what is on the page stays on the page while it grows:
// a replaced row loses the click that is under way, a replaced answer loses the
// selection, and both would start their animations again at every word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createConversation } from '../src/ui/conversation.js';
import { createConversationView } from '../src/ui/conversation-view.js';
import { renderMarkdown } from '../src/ui/markdown-view.js';
import { createSidebar } from '../src/ui/sidebar.js';
import { createPanels } from '../src/ui/panels.js';

test('an answer keeps its element while it grows', () => {
  installDom();
  const store = createConversation({ now: () => 1000 });
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  store.apply({ type: 'task-start' });
  store.apply({ type: 'thinking', text: 'Let me look' });
  view.render(store.snapshot(), 1000);
  const root = container.children[0];
  findAll(root, 'thinking-toggle')[0].click();
  assert.equal(findAll(root, 'thinking-toggle')[0].getAttribute('aria-expanded'), 'true');
  store.apply({ type: 'thinking', text: ' at the file.' });
  store.apply({ type: 'text', text: 'First.\n\nSec' });
  view.render(store.snapshot(), 2000);
  const first = findAll(root, 'md-p')[0];
  store.apply({ type: 'text', text: 'ond **bold**.' });
  view.render(store.snapshot(), 3000);
  assert.equal(container.children[0], root);
  assert.equal(findAll(root, 'thinking-body')[0].textContent, 'Let me look at the file.');
  assert.equal(findAll(root, 'md-p')[0], first);
  assert.equal(findAll(root, 'msg-agent-body')[0].textContent, 'First.Second bold.');
  // The first word of the answer ended the thinking, so its time stands still.
  assert.equal(findAll(root, 'thinking-toggle')[0].textContent, 'Thought for 1 s');
});

test('a command says when it waits and when it runs, on the same line', () => {
  installDom();
  const store = createConversation();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  const label = () => findAll(container, 'tool-label')[0].textContent;
  store.apply({ type: 'task-start' });
  store.apply({ type: 'tool-start', callId: 'c', name: 'run_command', args: '{"command":"npm test"}' });
  view.render(store.snapshot(), 1);
  const line = container.children[0];
  assert.equal(label(), 'Running npm test');
  store.apply({ type: 'approval', approvalId: 'a', callId: 'c', request: { kind: 'command', command: 'npm test' } });
  view.render(store.snapshot(), 2);
  assert.equal(label(), 'Waiting to run npm test');
  store.apply({ type: 'approval-decided', approvalId: 'a' });
  view.render(store.snapshot(), 3);
  assert.equal(label(), 'Running npm test');
  store.apply({ type: 'tool-output', callId: 'c', text: '5 passed' });
  store.apply({ type: 'tool-end', callId: 'c' });
  view.render(store.snapshot(), 4);
  assert.equal(label(), 'Ran npm test, 5 passed');
  assert.equal(container.children[0], line);
});

test('Markdown that changes kind, shrinks and grows ends up the same as drawn at once', () => {
  installDom();
  const grown = new FakeElement('div');
  const full = '# Title\n\nText one\nmore\n\n- a\n- b\n  - c\n\n```js\nlet a = 1;\nlet b;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nEnd `x`';
  for (let i = 1; i <= full.length; i++) renderMarkdown(grown, full.slice(0, i));
  const once = new FakeElement('div');
  renderMarkdown(once, full);
  const shape = (n) => (n instanceof FakeElement ? `${n.tagName}.${n.className.replace('enter-soft', '').trim()}(${n.childNodes.map(shape).join('')})` : n.textContent);
  assert.equal(shape(grown), shape(once));
  renderMarkdown(grown, 'short');
  assert.equal(grown.children.length, 1);
});

test('a task row stays the same element, and only a new task moves in', () => {
  const byId = installDom();
  const picked = [];
  const sidebar = createSidebar({ agent: {}, onSelectFolder() {}, onSelectTask: (id) => picked.push(id), refresh: async () => {} });
  const state = { folders: [{ id: 'f', name: 'game', path: 'F:\\game' }], tasks: [{ id: 't1', folderId: 'f', title: 'One', status: 'done' }], running: [] };
  sidebar.render(state, 'f', null);
  const list = byId.get('side-scroll');
  const row = findAll(list, 'side-task-row')[0];
  const next = { ...state, running: ['t1'], tasks: [{ id: 't2', folderId: 'f', title: 'Two', status: 'active' }, { ...state.tasks[0], title: 'Renamed' }] };
  sidebar.render(next, 'f', 't1');
  const rows = findAll(list, 'side-task-row');
  assert.deepEqual(rows.map((r) => r.textContent), ['Two', 'Renamed']);
  assert.equal(rows[1], row);
  assert.ok(row.classList.contains('selected'));
  assert.ok(findAll(row, 'side-task-dot')[0].classList.contains('running'));
  assert.deepEqual(findAll(list, 'side-task').map((r) => r.classList.contains('enter')), [true, false]);
  row.click();
  assert.deepEqual(picked, ['t1']);
  sidebar.render({ ...state, tasks: [] }, 'f', null);
  assert.equal(findAll(list, 'side-task').length, 0);
});

test('the plan moves its steps on in place, and the waiting notice can be called off', () => {
  installDom();
  const planEl = new FakeElement('div');
  const noticesEl = new FakeElement('div');
  let called = 0;
  const panels = createPanels({ planEl, noticesEl, conversationEl: new FakeElement('div'), onDontContinue: () => { called++; } });
  const snap = (a, b) => ({ running: true, plan: [{ text: 'Look', status: a }, { text: 'Fix', status: b }], items: [], memory: {} });
  panels.renderPlan(snap('active', 'pending'));
  const first = findAll(planEl, 'plan-step')[0];
  panels.renderPlan(snap('done', 'active'));
  assert.equal(findAll(planEl, 'plan-step')[0], first);
  assert.ok(first.classList.contains('just-done'));
  assert.ok(findAll(planEl, 'plan-step')[1].classList.contains('active'));
  panels.renderPlan({ running: false, plan: null });
  assert.equal(planEl.hidden, true);
  panels.renderNotices({ running: false, lastEnd: { reason: 'error', connectionLost: true }, memory: {} }, null, { continuing: true });
  assert.match(noticesEl.textContent, /goes on by itself/);
  findAll(noticesEl, 'btn')[0].click();
  assert.equal(called, 1);
  assert.ok(!noticesEl.textContent.includes('Try again'));
});

test('nothing moves while he reviews: the review line is not a message', () => {
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  const item = (id, text) => ({ id, kind: 'agent', text, thinking: '', thinkingStartedAt: null, thinkingEndedAt: null, thinkingDone: true, rev: 0 });
  const items = [item('agent-1', 'The file is there.'), item('agent-2', 'I look again.'), item('agent-3', 'It reads well.')];
  const shot = (list, more = {}) => ({ items: list, storeId: 1, epoch: 1, running: true, reviewing: true, reviewAfter: 'agent-1', ...more });
  view.render(shot(items.slice(0, 1)), 0);
  view.render(shot(items.slice(0, 2)), 0);
  view.render(shot(items), 0);
  const order = container.childNodes.map((n) => n.textContent);
  assert.deepEqual(order, ['The file is there.', 'Reviewing the changes', 'I look again.', 'It reads well.']);
  // From now on every redraw leaves every node alone.
  let moves = 0;
  for (const node of container.childNodes) { const after = node.after.bind(node); node.after = (...n) => { moves += 1; after(...n); }; }
  for (const name of ['append', 'insertBefore']) { const real = container[name].bind(container); container[name] = (...n) => { moves += 1; return real(...n); }; }
  for (let i = 1; i < 5; i++) view.render(shot([...items.slice(0, 2), { ...items[2], text: `It reads well.${'!'.repeat(i)}`, rev: i }]), i);
  assert.equal(moves, 0);
  assert.deepEqual(container.childNodes.map((n) => n.textContent)[1], 'Reviewing the changes');
});
