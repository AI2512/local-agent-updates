// conversation-view.test.js — the DOM of the conversation, on a small fake
// DOM. Covers the problems the hidden checks found: elements reused across a
// reseeded conversation (wrong place, lost group members), tool details open
// from the start, and the finished thinking line losing its time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createConversation } from '../src/ui/conversation.js';
import { createConversationView } from '../src/ui/conversation-view.js';

installDom();

function conversationA() {
  // The hidden check's task: first message, answer; then "use tools", a tool
  // call, and "Tools done.".
  const store = createConversation();
  store.loadTask({
    data: {
      messages: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'answer' },
        { role: 'user', content: 'use tools' },
      ],
    },
  }, []);
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'search_text', args: '{"query":"three"}' });
  store.apply({ type: 'tool-output', taskId: 't1', callId: 'c1', text: '3 matches' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Tools done.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });
  return store;
}

test('the tool line sits between the messages, not above them', () => {
  const store = conversationA();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  assert.equal(container.children.length, 5);
  assert.ok(container.children[0].classList.contains('msg-user'));
  assert.ok(container.children[1].classList.contains('msg-agent'));
  assert.match(container.children[2].textContent, /use tools/);
  assert.ok(container.children[3].classList.contains('tool'));
  assert.match(container.children[4].textContent, /Tools done\./);
  // No empty answer between the tool and the answer.
  assert.equal(findAll(container, 'msg-agent').length, 2);
});

test('a reseeded conversation rebuilds instead of reusing old elements', () => {
  const store = conversationA();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  assert.equal(container.children.length, 5);

  store.loadTask({
    data: {
      messages: [
        { role: 'user', content: 'other' },
        { role: 'assistant', content: 'other answer' },
      ],
    },
  }, []);
  view.render(store.snapshot(), 5000);
  assert.equal(container.children.length, 2);
  assert.match(container.children[0].textContent, /other/);
  assert.match(container.children[1].textContent, /other answer/);
});

test('elements return to snapshot order after a manual move', () => {
  const store = conversationA();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  // Something moved the first two children out of order.
  const [first, second] = container.children;
  container.insertBefore(second, first);
  assert.equal(container.children[0], second);
  view.render(store.snapshot(), 5000);
  assert.equal(container.children[0], first);
  assert.equal(container.children[1], second);
});

test('tool details are closed until the line is clicked', () => {
  const store = conversationA();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  const details = findAll(container, 'tool-details');
  assert.equal(details.length, 1);
  assert.equal(details[0].hidden, true);
  const line = findAll(container, 'tool-line')[0];
  line.click();
  assert.equal(details[0].hidden, false);
  line.click();
  assert.equal(details[0].hidden, true);
});

test('the finished thinking line keeps its time', () => {
  let t = 1000;
  const store = createConversation({ now: () => t });
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'Let me look.' });
  t = 13000;
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Done.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });

  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 13000);
  const label = findAll(container, 'thinking-toggle')[0];
  assert.match(label.textContent, /Thought for 12 s/);
});

test('the active thinking line counts up', () => {
  let t = 1000;
  const store = createConversation({ now: () => t });
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'Let me look.' });

  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 1900);
  const label = findAll(container, 'thinking-toggle')[0];
  assert.match(label.textContent, /Thinking, 1 s/);

  // Ends the run so the once-a-second tick is cleared.
  t = 2000;
  store.apply({ type: 'task-end', taskId: 't1', reason: 'stopped' });
  view.render(store.snapshot(), 2000);
});

test('four reads in one reply form one group of four', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  for (const [i, name] of ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt'].entries()) {
    store.apply({ type: 'tool-start', taskId: 't1', callId: `c${i}`, name: 'read_file', args: JSON.stringify({ path: name }) });
    store.apply({ type: 'tool-output', taskId: 't1', callId: `c${i}`, text: `content of ${name}` });
    store.apply({ type: 'tool-end', taskId: 't1', callId: `c${i}` });
  }
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Read them.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });

  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  const tools = findAll(container, 'tool');
  assert.equal(tools.length, 1);
  assert.match(findAll(container, 'tool-label')[0].textContent, /Read 4 files/);
  const details = findAll(container, 'tool-details')[0];
  assert.equal(details.hidden, true);
  findAll(container, 'tool-line')[0].click();
  assert.equal(details.hidden, false);
  assert.equal(findAll(container, 'tool-args').length, 4);
});

test('a reseeded group shows the new members, not the old ones', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  for (const [i, name] of ['f1.txt', 'f2.txt'].entries()) {
    store.apply({ type: 'tool-start', taskId: 't1', callId: `c${i}`, name: 'read_file', args: JSON.stringify({ path: name }) });
    store.apply({ type: 'tool-end', taskId: 't1', callId: `c${i}` });
  }
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });

  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  view.render(store.snapshot(), 5000);
  assert.match(findAll(container, 'tool-label')[0].textContent, /Read 2 files/);

  // The same task is opened again with four reads: the group id is the same,
  // so without the epoch the old two-member element would stay.
  const again = createConversation();
  again.loadTask({
    data: {
      messages: [{
        role: 'assistant',
        content: '',
        tool_calls: ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt'].map((path, i) => ({
          id: `c${i}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path }) },
        })),
      }],
    },
  }, []);
  view.render(again.snapshot(), 5000);
  assert.match(findAll(container, 'tool-label')[0].textContent, /Read 4 files/);
});

test('a group that grows while the window renders keeps every member', () => {
  // The real window draws after every event. The group first appears when the
  // second read has finished, and reads three and four finish later with a
  // smaller rev than the first member, so the group's rev must cover every
  // member or the view never rebuilds the group line.
  const store = createConversation();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  store.apply({ type: 'task-start', taskId: 't1' });
  view.render(store.snapshot(), 5000);
  for (const [i, name] of ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt'].entries()) {
    store.apply({ type: 'tool-start', taskId: 't1', callId: `c${i}`, name: 'read_file', args: JSON.stringify({ path: name }) });
    view.render(store.snapshot(), 5000);
    store.apply({ type: 'tool-end', taskId: 't1', callId: `c${i}` });
    view.render(store.snapshot(), 5000);
  }
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Read them.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });
  view.render(store.snapshot(), 5000);

  const tools = findAll(container, 'tool');
  assert.equal(tools.length, 1);
  assert.match(findAll(container, 'tool-label')[0].textContent, /Read 4 files/);
  findAll(container, 'tool-line')[0].click();
  const details = findAll(container, 'tool-details')[0];
  assert.equal(details.hidden, false);
  assert.equal(findAll(container, 'tool-args').length, 4);
  const shown = details.textContent;
  for (const name of ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt']) {
    assert.ok(shown.includes(name), `${name} is missing from the group`);
  }
});

test('an open group stays open when it grows', () => {
  const store = createConversation();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  store.apply({ type: 'task-start', taskId: 't1' });
  for (const [i, name] of ['f1.txt', 'f2.txt'].entries()) {
    store.apply({ type: 'tool-start', taskId: 't1', callId: `c${i}`, name: 'read_file', args: JSON.stringify({ path: name }) });
    store.apply({ type: 'tool-end', taskId: 't1', callId: `c${i}` });
  }
  view.render(store.snapshot(), 5000);
  findAll(container, 'tool-line')[0].click();
  assert.equal(findAll(container, 'tool-details')[0].hidden, false);

  // Reads three and four finish: the group is rebuilt with the new members,
  // and the person's open state lives on the group id, so it stays open.
  for (const [i, name] of ['f3.txt', 'f4.txt'].entries()) {
    store.apply({ type: 'tool-start', taskId: 't1', callId: `c${i + 2}`, name: 'read_file', args: JSON.stringify({ path: name }) });
    store.apply({ type: 'tool-end', taskId: 't1', callId: `c${i + 2}` });
  }
  view.render(store.snapshot(), 5000);
  assert.match(findAll(container, 'tool-label')[0].textContent, /Read 4 files/);
  const details = findAll(container, 'tool-details')[0];
  assert.equal(details.hidden, false);
  assert.equal(findAll(container, 'tool-args').length, 4);
});

// ---------------------------------------------------------------- approvals

const smallDiff = {
  added: 1,
  removed: 1,
  hunks: [{ oldStart: 1, newStart: 1, lines: [
    { type: 'same', text: 'a' },
    { type: 'remove', text: 'b' },
    { type: 'add', text: 'c' },
  ] }],
};

function approvalStore(kind) {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({
    type: 'approval',
    taskId: 't1',
    approvalId: 'a1',
    callId: 'c1',
    request: { kind: 'change', change: { id: 'ch1', kind, path: 'b1.txt', diff: smallDiff } },
  });
  return store;
}

function approvalButtons(store) {
  const container = new FakeElement('div');
  createConversationView(container, {}).render(store.snapshot(), 5000);
  const card = findAll(container, 'approval-card')[0];
  return findAll(card, 'btn').map((b) => b.textContent);
}

test('a change card offers Accept, Reject and Accept all in this task', () => {
  // Creating and editing are covered by accept all; both kinds offer it.
  assert.deepEqual(approvalButtons(approvalStore('create')),
    ['Accept', 'Reject', 'Accept all in this task']);
  assert.deepEqual(approvalButtons(approvalStore('edit')),
    ['Accept', 'Reject', 'Accept all in this task']);
});

test('a deletion card does not offer Accept all in this task', () => {
  // Accept all covers creating and editing files, never deleting them, so the
  // deletion card shows only Accept and Reject.
  const labels = approvalButtons(approvalStore('delete'));
  assert.deepEqual(labels, ['Accept', 'Reject']);
});

test('the command card shows the full command, the folder and the warning', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({
    type: 'approval',
    taskId: 't1',
    approvalId: 'a2',
    callId: 'c2',
    request: { kind: 'command', command: 'npm install', folder: 'D:\\projects\\app', why: 'npm install is not on the safe list.' },
  });
  const container = new FakeElement('div');
  createConversationView(container, {}).render(store.snapshot(), 5000);
  const card = findAll(container, 'approval-card')[0];
  const text = card.textContent;
  assert.ok(text.includes('npm install'), 'the full command is missing');
  assert.ok(text.includes('D:\\projects\\app'), 'the folder is missing');
  assert.ok(text.includes('This command can reach files outside your folder.'), 'the warning is missing');
  assert.deepEqual(findAll(card, 'btn').map((b) => b.textContent), ['Run once', "Don't run", 'Allow all commands in this task']);
});

// ---------------------------------------------------------------- review line

test('the review line sits between the final answer and the review answer', () => {
  // The real window: "Made it." streams, the review event arrives, the model
  // answers again. The quiet line must stay between the two messages, not
  // drift to the end of the conversation, and go when the run ends.
  const store = createConversation();
  const container = new FakeElement('div');
  const view = createConversationView(container, {});
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Made it.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  view.render(store.snapshot(), 5000);

  store.apply({ type: 'review', taskId: 't1' });
  view.render(store.snapshot(), 5000);
  const lines = findAll(container, 'review-line');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].textContent, 'Reviewing the changes');
  // Right after "Made it.", which is the last message so far.
  assert.equal(container.children[container.children.length - 1], lines[0]);

  // The review answer streams in: the line stays between the two messages.
  store.apply({ type: 'text', taskId: 't1', text: 'Reviewed: all good.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  view.render(store.snapshot(), 5000);
  const texts = container.children.map((child) => child.textContent);
  assert.deepEqual(texts, ['Made it.', 'Reviewing the changes', 'Reviewed: all good.']);

  // The run ends and the line goes away.
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done' });
  view.render(store.snapshot(), 5000);
  assert.equal(findAll(container, 'review-line').length, 0);
});