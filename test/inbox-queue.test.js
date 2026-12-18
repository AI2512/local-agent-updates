// inbox-queue.test.js — what the person writes while he works, and the line of tasks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInbox, userContent } from '../src/main/inbox.js';
import { createQueue } from '../src/main/queue.js';
import { createAgent } from '../src/core/agent.js';

const PNG = 'data:image/png;base64,AAAA';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// An agent whose model answers from a list; before(n) runs while reply n is written.
function agentWith({ replies, inbox, before = () => {}, saved = 0 }) {
  const sent = [];
  let n = 0;
  const agent = createAgent({
    taskId: 't', systemPrompt: 's', tools: [], inbox, getSavedChanges: () => saved,
    runTool: async () => ({ text: 'tool done' }),
    context: { fit: async (m) => ({ messages: m, used: 1 }), recordUsage() {}, toJSON: () => ({}) },
    model: { async chat({ messages }) { sent.push(messages.slice(1)); before(n); return { ok: true, message: { role: 'assistant', ...replies[n++] }, finishReason: 'stop' }; } },
  });
  return { agent, sent };
}
const call = (id) => ({ content: '', tool_calls: [{ id, type: 'function', function: { name: 'list_files', arguments: '{}' } }] });

test('a message is read after the step that is going on, with its pictures', async () => {
  const events = [];
  const inbox = createInbox({ emit: (e) => events.push(e) });
  const { agent, sent } = agentWith({ inbox, replies: [call('a'), { content: 'Done.' }], before: (n) => { if (n === 0) inbox.add('Use the other camera', [PNG, 'http://bad']); } });
  const result = await agent.send([], 'Fix it');
  assert.equal(result.reason, 'done');
  assert.deepEqual(result.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'user', 'assistant']);
  assert.deepEqual(sent[1].at(-1), { role: 'user', content: [{ type: 'text', text: 'Use the other camera' }, { type: 'image_url', image_url: { url: PNG } }] });
  assert.deepEqual(events.map((e) => e.type), ['message-waiting', 'message-read']);
  assert.equal(events[0].message.id, events[1].id);
});

test('a message during the last answer keeps him going', async () => {
  const inbox = createInbox({ emit() {} });
  const { agent } = agentWith({ inbox, replies: [{ content: 'All done.' }, { content: 'And the tests too.' }], before: (n) => { if (n === 0) inbox.add('Also run the tests'); } });
  const result = await agent.send([], 'Fix it');
  assert.equal(result.detail, 'And the tests too.');
  assert.deepEqual(result.messages.map((m) => m.content), ['Fix it', 'All done.', 'Also run the tests', 'And the tests too.']);
});

test('after the run nothing is taken in any more, and nothing is lost', () => {
  const inbox = createInbox({ emit() {} });
  inbox.add('too late');
  assert.deepEqual(inbox.rest(), ['too late']);
  assert.equal(inbox.add('later'), false);
  assert.equal(userContent('a', []), 'a');
});

async function line(t, { dataDir = null } = {}) {
  const dir = dataDir || await fs.mkdtemp(path.join(os.tmpdir(), 'la-queue-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const world = { dir, started: [], busy: true, ready: true, refuse: new Set() };
  world.queue = await createQueue({
    dataDir: dir, emit() {}, setTimer: (f) => setTimeout(f, 5), isBusy: () => world.busy, isReady: async () => world.ready,
    start: async (e) => { if (world.refuse.has(e.taskId)) return { ok: false }; world.started.push(e); world.busy = true; world.queue.onEvent({ type: 'task-start' }); return { ok: true }; },
  });
  world.end = async (reason = 'done') => { world.busy = false; world.queue.onEvent({ type: 'task-end', reason }); await wait(40); };
  return world;
}

test('the line goes on by itself, one task at a time, in order', async (t) => {
  const w = await line(t);
  assert.equal(await w.queue.add('a', 'first'), 1);
  assert.equal(await w.queue.add('b', 'second', { effort: 'low', images: [PNG] }), 2);
  assert.equal(await w.queue.add('a', 'and this'), 1, 'a second message joins its task');
  await w.end();
  assert.deepEqual(w.started.map((e) => [e.taskId, e.text, e.more.length]), [['a', 'first', 1]]);
  await w.end('error');
  assert.deepEqual([w.started[1].taskId, w.started[1].options], ['b', { effort: 'low', images: [PNG] }]);
  assert.deepEqual(w.queue.list(), []);
});

test('Stop holds the line until the person says go; the front can be changed', async (t) => {
  const w = await line(t);
  await w.queue.add('a', '1');
  await w.queue.add('b', '2');
  await w.queue.toFront('b');
  await w.end('stopped');
  assert.equal(w.queue.isPaused(), true);
  assert.equal(w.started.length, 0);
  await w.queue.go();
  assert.equal(w.started[0].taskId, 'b');
  assert.equal(w.queue.isPaused(), false);
});

test('the line waits for the model, skips a task that cannot start, and survives a restart', async (t) => {
  const w = await line(t);
  w.ready = false;
  for (const id of ['a', 'b', 'c']) await w.queue.add(id, id);
  await w.end();
  assert.equal(w.started.length, 0);
  w.ready = true;
  w.refuse.add('a');
  await wait(80);
  assert.deepEqual(w.started.map((e) => e.taskId), ['b']);
  const later = await line(t, { dataDir: w.dir });
  assert.deepEqual([later.queue.list(), later.queue.isPaused()], [['c'], true], 'after a restart it waits for the person');
  assert.equal((await later.queue.remove('c')).text, 'c');
  assert.equal(await later.queue.remove('c'), null);
});
