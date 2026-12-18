// conversation.test.js — the event-to-state logic of the conversation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createConversation, toolLabel } from '../src/ui/conversation.js';

function kinds(snapshot) {
  return snapshot.items.map((item) => item.kind);
}

test('thinking and text stream into one agent item', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'Let me ' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'look.' });
  store.apply({ type: 'text', taskId: 't1', text: 'Hello' });
  store.apply({ type: 'text', taskId: 't1', text: ' world' });
  const snap = store.snapshot();
  assert.equal(snap.running, true);
  assert.equal(snap.items.length, 1);
  const agent = snap.items[0];
  assert.equal(agent.kind, 'agent');
  assert.equal(agent.thinking, 'Let me look.');
  assert.equal(agent.text, 'Hello world');
  // The first word of the answer ends the thinking, so its time stands still.
  assert.equal(agent.thinkingDone, true);
  assert.equal(typeof agent.thinkingStartedAt, 'number');
});

test('turn-end closes the answer and the next text starts a new one', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'first' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'second' });
  const snap = store.snapshot();
  assert.equal(snap.items.length, 2);
  assert.equal(snap.items[0].text, 'first');
  assert.equal(snap.items[0].streaming, false);
  assert.equal(snap.items[1].text, 'second');
  assert.equal(snap.items[1].streaming, true);
});

test('task-end closes everything and records the reason', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'answer' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done', detail: 'answer' });
  const snap = store.snapshot();
  assert.equal(snap.running, false);
  assert.equal(snap.items[0].streaming, false);
  assert.equal(snap.items[1].status, 'done');
  assert.deepEqual(snap.lastEnd, { reason: 'done', detail: 'answer', connectionLost: false });
});

test('task-end keeps the connectionLost flag', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'error', detail: 'lost', connectionLost: true });
  assert.deepEqual(store.snapshot().lastEnd, { reason: 'error', detail: 'lost', connectionLost: true });
});

test('events that arrive after Stop are ignored', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'answer so far' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'stopped', detail: 'Stopped by the person.' });

  // The stream was on its way when Stop was pressed.
  store.apply({ type: 'text', taskId: 't1', text: ' late token' });
  store.apply({ type: 'thinking', taskId: 't1', text: ' late thought' });
  store.apply({ type: 'tool-output', taskId: 't1', callId: 'c1', text: ' late output' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c2', name: 'read_file', args: '{"path":"b.js"}' });
  store.apply({ type: 'approval', taskId: 't1', approvalId: 'a1', callId: 'c1', kind: 'change', request: { kind: 'change' } });

  const snap = store.snapshot();
  assert.equal(snap.running, false);
  assert.equal(snap.items.length, 2);
  assert.equal(snap.items[0].text, 'answer so far');
  assert.equal(snap.items[1].kind, 'tool');
  assert.equal(snap.items[1].output, '');
  assert.equal(snap.items[1].status, 'done');

  // A new run accepts events again.
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'fresh' });
  const after = store.snapshot();
  assert.equal(after.running, true);
  assert.equal(after.items[2].text, 'fresh');
});

test('tool calls get labels and results', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'run_command', args: '{"command":"node --test"}' });
  store.apply({ type: 'tool-output', taskId: 't1', callId: 'c1', text: '# pass 14\n# fail 0\n' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  const snap = store.snapshot();
  const tool = snap.items[0];
  assert.equal(tool.status, 'done');
  assert.equal(toolLabel(tool.name, tool.args, tool), 'Ran node --test, 14 passed');
});

test('a failed tool is marked failed', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: true });
  assert.equal(store.snapshot().items[0].status, 'failed');
});

test('consecutive finished reads become one group', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  for (const [callId, p] of [['c1', 'a.js'], ['c2', 'b.js'], ['c3', 'c.js']]) {
    store.apply({ type: 'tool-start', taskId: 't1', callId, name: 'read_file', args: `{"path":"${p}"}` });
    store.apply({ type: 'tool-end', taskId: 't1', callId, failed: false });
  }
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c4', name: 'search_text', args: '{"query":"x"}' });
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool-group', 'tool']);
  assert.equal(snap.items[0].items.length, 3);
});

test('a group breaks when a read is still running', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c2', name: 'read_file', args: '{"path":"b.js"}' });
  const snap = store.snapshot();
  // One finished read is not a group yet; the running one joins it when it ends.
  assert.deepEqual(kinds(snap), ['tool', 'tool']);
  assert.equal(snap.items[0].callId, 'c1');
  assert.equal(snap.items[1].status, 'running');
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c2', failed: false });
  const after = store.snapshot();
  assert.deepEqual(kinds(after), ['tool-group']);
  assert.equal(after.items[0].items.length, 2);
});

test('a single read stays a plain tool item', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  assert.deepEqual(kinds(store.snapshot()), ['tool']);
});

test('the plan and the memory arrive as events', () => {
  const store = createConversation();
  store.apply({ type: 'plan', taskId: 't1', steps: [{ text: 'Read', status: 'done' }, { text: 'Fix', status: 'active' }] });
  store.apply({ type: 'context', taskId: 't1', used: 22282, shortened: false });
  const snap = store.snapshot();
  assert.equal(snap.plan.length, 2);
  assert.equal(snap.plan[1].status, 'active');
  assert.equal(snap.memoryPercent, 34);
  assert.equal(snap.memory.shortened, false);
});

test('approvals appear and disappear', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'edit_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'approval', taskId: 't1', approvalId: 'a1', callId: 'c1', name: 'edit_file', kind: 'change', request: { kind: 'change', change: { path: 'a.js' } } });
  let snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool', 'approval']);
  assert.equal(snap.items[1].approvalId, 'a1');
  assert.equal(snap.items[1].request.kind, 'change');

  store.apply({ type: 'approval-done', taskId: 't1', callId: 'c1', allowed: true });
  snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool']);
});

test('approval-decided removes by approval id', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'approval', taskId: 't1', approvalId: 'a1', callId: 'c1', kind: 'command', request: { kind: 'command', command: 'npm install' } });
  store.apply({ type: 'approval-decided', approvalId: 'a1', taskId: 't1', allowed: true });
  assert.deepEqual(kinds(store.snapshot()), []);
});

test('loadTask seeds the conversation from saved messages', () => {
  const store = createConversation();
  store.loadTask({
    id: 't1',
    data: {
      messages: [
        { role: 'user', content: 'Fix the bug' },
        { role: 'assistant', content: 'Looking.', reasoning_content: 'Hmm.', tool_calls: [{ id: 'c1', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: '1| const x = 1' },
        { role: 'assistant', content: 'Fixed it.' },
      ],
    },
  }, [{ id: 'ch1', path: 'a.js', status: 'applied' }]);
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['user', 'agent', 'tool', 'agent']);
  assert.equal(snap.items[0].text, 'Fix the bug');
  assert.equal(snap.items[1].thinking, 'Hmm.');
  assert.equal(snap.items[1].thinkingDone, true);
  assert.equal(snap.items[2].output, '1| const x = 1');
  assert.equal(snap.items[2].status, 'done');
  assert.equal(snap.items[3].text, 'Fixed it.');
  assert.equal(snap.changes.length, 1);
  assert.equal(snap.running, false);
});

test('loadTask with no data is an empty conversation', () => {
  const store = createConversation();
  store.loadTask({ id: 't1', data: {} }, null);
  const snap = store.snapshot();
  assert.deepEqual(snap.items, []);
  assert.deepEqual(snap.changes, []);
  assert.equal(snap.memoryPercent, null);
});

test('toolLabel covers every tool', () => {
  assert.equal(toolLabel('read_file', { path: 'src/app.js' }), 'Read src/app.js');
  assert.equal(toolLabel('list_files', { path: 'src' }), 'Listed src');
  assert.equal(toolLabel('list_files', {}), 'Listed files');
  assert.equal(toolLabel('search_text', { query: 'login' }), 'Searched for login');
  assert.equal(toolLabel('edit_file', { path: 'a.js' }), 'Edited a.js');
  assert.equal(toolLabel('write_file', { path: 'a.js' }), 'Wrote a.js');
  assert.equal(toolLabel('delete_file', { path: 'a.js' }), 'Deleted a.js');
  assert.equal(toolLabel('check_syntax', { path: 'a.js' }), 'Checked a.js');
  assert.equal(toolLabel('run_command', { command: 'git status' }), 'Ran git status');
  assert.equal(toolLabel('run_command', { command: 'npm test' }, { status: 'failed' }), 'Ran npm test, failed');
  assert.equal(toolLabel('update_plan', {}), 'Updated the plan');
  assert.equal(toolLabel('something_new', {}), 'something_new');
});

test('tool-start closes the streaming answer before the tool', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Let me read.' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  const snap = store.snapshot();
  assert.equal(snap.items[0].streaming, false);
  assert.equal(snap.items[1].kind, 'tool');
});

test('broken args JSON does not break the store', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: true });
  const tool = store.snapshot().items[0];
  assert.deepEqual(tool.args, {});
  assert.equal(toolLabel(tool.name, tool.args, tool), 'Read a file');
});

test('loadTask keeps the shortened flag from the saved context', () => {
  const store = createConversation();
  store.loadTask(
    { id: 't1', data: { messages: [], context: { ratio: 1, summary: { text: 'Goal: fix the bug.', coveredCount: 4 } } } },
    [],
  );
  const snap = store.snapshot();
  assert.equal(snap.memory.shortened, true);
  assert.equal(snap.memory.used, null);
});

test('loadTask without a summary starts unshortened', () => {
  const store = createConversation();
  store.loadTask({ id: 't1', data: { messages: [], context: { ratio: 1, summary: null } } }, []);
  assert.equal(store.snapshot().memory.shortened, false);
  const plain = createConversation();
  plain.loadTask({ id: 't2', data: { messages: [] } }, []);
  assert.equal(plain.snapshot().memory.shortened, false);
});

test('a context event replaces the seeded memory', () => {
  const store = createConversation();
  store.loadTask({ id: 't1', data: { messages: [], context: { ratio: 1, summary: { text: 'Old.', coveredCount: 2 } } } }, []);
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'context', taskId: 't1', used: 20000, shortened: false });
  const snap = store.snapshot();
  assert.equal(snap.memory.used, 20000);
  assert.equal(snap.memory.shortened, false);
});

// ------------------------------------------------- placement and gaps

test('turn-end after a tool call leaves no empty answer', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'search_text', args: '{"query":"three"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'turn-end', taskId: 't1' });
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool']);
});

test('a tool line stays between the messages around it', () => {
  const store = createConversation();
  store.loadTask({
    id: 't1',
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
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Tools done.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['user', 'agent', 'user', 'tool', 'agent']);
  assert.equal(snap.items[2].text, 'use tools');
  assert.equal(snap.items[3].kind, 'tool');
  assert.equal(snap.items[4].text, 'Tools done.');
});

test('an empty agent item is never shown', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  // A text event with nothing in it opens an answer that has no content.
  store.apply({ type: 'text', taskId: 't1', text: '' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'text', taskId: 't1', text: 'done' });
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool', 'agent']);
  assert.equal(snap.items[1].text, 'done');
});

test('four reads in one reply are one group of four', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  for (const [callId, p] of [['c1', 'f1.txt'], ['c2', 'f2.txt'], ['c3', 'f3.txt'], ['c4', 'f4.txt']]) {
    store.apply({ type: 'tool-start', taskId: 't1', callId, name: 'read_file', args: `{"path":"${p}"}` });
    store.apply({ type: 'tool-end', taskId: 't1', callId, failed: false });
  }
  store.apply({ type: 'turn-end', taskId: 't1' });
  const snap = store.snapshot();
  assert.deepEqual(kinds(snap), ['tool-group']);
  assert.equal(snap.items[0].items.length, 4);
  assert.deepEqual(snap.items[0].items.map((item) => item.args.path), ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt']);
});

test('the group rev changes when a member joins or grows', () => {
  // The view rebuilds a group only when its rev changes, so the rev must
  // cover every member: a joining member with a small rev still changes it.
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  store.apply({ type: 'tool-output', taskId: 't1', callId: 'c1', text: 'x' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1' });
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c2', name: 'read_file', args: '{"path":"b.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c2' });
  const group1 = store.snapshot().items[0];
  assert.equal(group1.kind, 'tool-group');

  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c3', name: 'read_file', args: '{"path":"c.js"}' });
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c3' });
  const group2 = store.snapshot().items[0];
  assert.equal(group2.items.length, 3);
  assert.notEqual(group2.rev, group1.rev, 'a joining member changes the rev');

  // A late output on a member that is already in the group changes it too.
  store.apply({ type: 'tool-output', taskId: 't1', callId: 'c1', text: 'more' });
  assert.notEqual(store.snapshot().items[0].rev, group2.rev, 'a growing member changes the rev');
});

test('loadTask bumps the epoch so the view drops old elements', () => {
  const store = createConversation();
  assert.equal(store.snapshot().epoch, 0);
  store.loadTask({ id: 't1', data: { messages: [{ role: 'user', content: 'a' }] } }, []);
  assert.equal(store.snapshot().epoch, 1);
  store.loadTask({ id: 't2', data: { messages: [] } }, []);
  assert.equal(store.snapshot().epoch, 2);
});

// ------------------------------------------------- thinking duration

test('the finished thinking line keeps its duration', () => {
  let t = 1000;
  const store = createConversation({ now: () => t });
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'Hmm.' });
  t = 13000;
  store.apply({ type: 'turn-end', taskId: 't1' });
  const agent = store.snapshot().items[0];
  assert.equal(agent.thinkingDone, true);
  assert.equal(agent.thinkingStartedAt, 1000);
  assert.equal(agent.thinkingEndedAt, 13000);
});

test('task-end and tool-start end the thinking time too', () => {
  let t = 500;
  const store = createConversation({ now: () => t });
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'thinking', taskId: 't1', text: 'Hmm.' });
  t = 4500;
  store.apply({ type: 'tool-start', taskId: 't1', callId: 'c1', name: 'read_file', args: '{"path":"a.js"}' });
  let agent = store.snapshot().items[0];
  assert.equal(agent.thinkingEndedAt, 4500);

  t = 9000;
  store.apply({ type: 'tool-end', taskId: 't1', callId: 'c1', failed: false });
  store.apply({ type: 'task-end', taskId: 't1', reason: 'done', detail: '' });
  const snap = store.snapshot();
  assert.equal(snap.running, false);
  assert.equal(snap.items[0].thinkingEndedAt, 4500, 'the first end wins');
});

test('a loaded thinking with no start time has no duration', () => {
  const store = createConversation();
  store.loadTask({
    id: 't1',
    data: { messages: [{ role: 'assistant', content: 'x', reasoning_content: 'Hmm.' }] },
  }, []);
  const agent = store.snapshot().items[0];
  assert.equal(agent.thinkingDone, true);
  assert.equal(agent.thinkingStartedAt, null);
  assert.equal(agent.thinkingEndedAt, null);
});

// ------------------------------------------------- the review line

test('the review event marks the conversation and every reset clears it', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'Made it.' });
  store.apply({ type: 'turn-end', taskId: 't1' });
  store.apply({ type: 'review', taskId: 't1' });
  let snap = store.snapshot();
  assert.equal(snap.reviewing, true);
  // The line sits after the message that was last when the review started.
  assert.equal(snap.reviewAfter, snap.items[0].id);

  // A new run starts the review over.
  store.apply({ type: 'task-start', taskId: 't1' });
  snap = store.snapshot();
  assert.equal(snap.reviewing, false);
  assert.equal(snap.reviewAfter, null);

  // The end of the run clears it too, whatever the reason.
  store.apply({ type: 'text', taskId: 't1', text: 'Reviewed.' });
  store.apply({ type: 'review', taskId: 't1' });
  assert.equal(store.snapshot().reviewing, true);
  store.apply({ type: 'task-end', taskId: 't1', reason: 'stopped', detail: 'Stopped by the person.' });
  snap = store.snapshot();
  assert.equal(snap.reviewing, false);
  assert.equal(snap.reviewAfter, null);

  // Switching tasks clears it as well.
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'text', taskId: 't1', text: 'x' });
  store.apply({ type: 'review', taskId: 't1' });
  store.loadTask({ id: 't2', data: { messages: [] } }, []);
  snap = store.snapshot();
  assert.equal(snap.reviewing, false);
  assert.equal(snap.reviewAfter, null);
});