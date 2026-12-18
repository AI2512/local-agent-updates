// rewind.test.js — going back in a chat and editing a message: what leaves the
// chat, which file changes go back, and what the window offers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openTasks } from '../src/core/tasks.js';
import { openChanges } from '../src/core/changes.js';
import { callsFrom, personIndex, rewound } from '../src/core/rewind.js';
import { CUT_TEXT, REVIEW_TEXT } from '../src/core/agent-texts.js';
import { PICTURE_LEAD } from '../src/core/tool-pictures.js';
import { createTaskActions } from '../src/main/task-actions.js';
import { isPersonMessage } from '../src/ui/message-parts.js';
import { savedItems } from '../src/ui/saved-items.js';
import { afterMessage, leftOver } from '../src/ui/rewind-view.js';

const person = (content) => ({ role: 'user', content });
const calls = (...list) => ({ role: 'assistant', content: null, tool_calls: list.map(([id, name = 'write_file', args = '{}']) => ({ id, type: 'function', function: { name, arguments: args } })) });
const result = (id) => ({ role: 'tool', tool_call_id: id, content: 'ok' });
const answer = (content) => ({ role: 'assistant', content });

test('the app\'s own messages to the model are never taken for the person\'s', () => {
  for (const text of [REVIEW_TEXT, CUT_TEXT, 'Before you finish, review your work. List each thing']) assert.equal(isPersonMessage(person(text)), false, text.slice(0, 30));
  assert.equal(isPersonMessage(person([{ type: 'text', text: PICTURE_LEAD }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }])), false);
  assert.equal(isPersonMessage(person('Review your work, please')), true);
  let n = 0;
  const items = savedItems([person('do it'), answer('Done.'), person(REVIEW_TEXT), answer('It is done.')], (p) => `${p}-${++n}`);
  assert.deepEqual(items.map((i) => [i.kind, i.text]), [['user', 'do it'], ['agent', 'Done.'], ['agent', 'It is done.']]);
});

test('the place, the calls after it, the notes and the summary', () => {
  const messages = [person('one'), calls(['a', 'save_notes', '{"text":"early"}']), result('a'), person(REVIEW_TEXT), answer('ok'), person('two'), calls(['b'], ['c', 'save_notes', '{"text":"late"}']), result('b'), result('c'), answer('done')];
  assert.equal(personIndex(messages, 0), 0);
  assert.equal(personIndex(messages, 1), 5);
  assert.equal(personIndex(messages, 2), -1);
  assert.deepEqual([...callsFrom(messages, 5)], ['b', 'c']);
  const back = rewound({ messages, notes: 'late', images: ['x'], effort: 'auto', context: { ratio: 3, summary: { text: 's', coveredCount: 7, v: 2 } }, status: 'done' }, 5);
  assert.equal(back.messages.length, 5);
  assert.deepEqual([back.notes, back.images, back.effort, back.status, back.context], ['early', [], 'auto', 'stopped', { ratio: 3, summary: null }]);
  assert.equal(rewound({ messages, context: { ratio: 3, summary: { text: 's', coveredCount: 4 } } }, 5).context.summary.text, 's', 'a summary of what stays still counts');
  assert.deepEqual([rewound({ messages }, 0).status, rewound({ messages }, 0).notes], ['active', null]);
});

async function setUp() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-rewind-'));
  const root = path.join(base, 'project');
  await fs.mkdir(root);
  const tasks = await openTasks({ dataDir: path.join(base, 'data') });
  const changes = await openChanges({ dataDir: path.join(base, 'data') });
  const events = [];
  const stopped = [];
  const actions = createTaskActions({
    tasks, changes, folders: { get: () => ({}) }, approvals: {}, emit: (e) => events.push(e),
    taskRunner: { running: new Map(), stopRunning: async (id) => stopped.push(id) }, autoContinue: { cancel: () => false }, queue: { get: (id) => (id === 'waits' ? {} : null) },
  });
  const { task } = await tasks.create('f', 'make a page');
  const write = async (callId, file, content) => {
    const made = await changes.proposeWrite({ taskId: task.id, callId, root, path: file, content });
    assert.equal((await changes.apply(made.change.id)).ok, true);
  };
  return { root, tasks, changes, actions, events, stopped, task, write, read: (f) => fs.readFile(path.join(root, f), 'utf8').catch(() => null) };
}

test('going back undoes the changes after the message, and only those', async () => {
  const t = await setUp();
  await t.write('a', 'page.txt', 'first\n');
  await t.write('b', 'page.txt', 'second\n');
  await t.write('c', 'new.txt', 'new\n');
  await t.tasks.save(t.task.id, { messages: [person('make a page'), calls(['a']), result('a'), answer('ok'), person([{ type: 'text', text: 'change it' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }]), calls(['b'], ['c']), result('b'), result('c'), answer('ok')], status: 'done' });

  assert.equal((await t.actions.rewind(t.task.id, 1, { text: 'something else' })).ok, false, 'never cut at another place');
  assert.equal((await t.actions.rewind(t.task.id, 5)).ok, false);
  assert.match((await t.actions.rewind('waits', 0)).reason, /waits in line/);

  const back = await t.actions.rewind(t.task.id, 1, { files: true, text: 'change it' });
  assert.deepEqual(back, { ok: true, text: 'change it', images: ['data:image/png;base64,AA'], undone: 2, failed: [], unknown: 0 });
  assert.equal(await t.read('page.txt'), 'first\n');
  assert.equal(await t.read('new.txt'), null);
  const { task } = await t.tasks.load(t.task.id);
  assert.equal(task.data.messages.length, 4);
  assert.ok(t.stopped.includes(t.task.id), 'a run is stopped first');
  assert.deepEqual(t.events.slice(-2), [{ type: 'rewound', taskId: t.task.id }, { type: 'state' }]);
});

test('without the files they stay; a file the person changed afterwards is never overwritten', async () => {
  const t = await setUp();
  await t.write('a', 'page.txt', 'first\n');
  await t.tasks.save(t.task.id, { messages: [person('make a page'), calls(['a']), result('a'), answer('ok')] });
  const kept = JSON.parse(JSON.stringify((await t.tasks.load(t.task.id)).task.data));
  await t.actions.rewind(t.task.id, 0);
  assert.equal(await t.read('page.txt'), 'first\n');
  await t.tasks.save(t.task.id, kept);
  await fs.writeFile(path.join(t.root, 'page.txt'), 'mine\n');
  const back = await t.actions.rewind(t.task.id, 0, { files: true, newText: 'make a better page' });
  assert.equal(back.undone, 0);
  assert.equal(back.failed[0].path, 'page.txt');
  assert.equal(await t.read('page.txt'), 'mine\n');
  assert.equal(leftOver(back), 'page.txt was changed again afterwards and stays as it is.');
  assert.equal((await t.tasks.load(t.task.id)).task.title, 'make a better page', 'a task named after its first message follows it');
});

test('changes of an older version go back only with the first message', async () => {
  const t = await setUp();
  await t.write(undefined, 'old.txt', 'old\n');
  await t.tasks.save(t.task.id, { messages: [person('make a page'), calls(['a']), result('a'), person('more'), answer('ok')] });
  const data = (await t.tasks.load(t.task.id)).task.data;
  const later = await t.actions.rewind(t.task.id, 1, { files: true });
  assert.deepEqual([later.undone, later.unknown], [0, 1]);
  assert.match(leftOver(later), /before this version/);
  await t.tasks.save(t.task.id, data);
  assert.deepEqual([(await t.actions.rewind(t.task.id, 0, { files: true })).undone, await t.read('old.txt')], [1, null]);
});

test('the window says what leaves and which changes can go back', () => {
  const tool = (callId, name) => ({ id: `tool-${callId}`, kind: 'tool', callId, name });
  const items = [{ id: 'u1', kind: 'user' }, tool('a', 'write_file'), { id: 'u2', kind: 'user' }, { id: 'g', kind: 'tool-group', items: [tool('r', 'read_file')] }, tool('b', 'edit_file'), tool('c', 'run_command'), { id: 'w', kind: 'user', note: 'waits' }];
  const changes = [{ callId: 'a', status: 'applied' }, { callId: 'b', status: 'applied' }, { callId: 'b', status: 'undone' }, { status: 'applied' }];
  const second = afterMessage(items, items[2], changes);
  assert.deepEqual([second.n, second.changes, second.unknown, second.commands], [1, 1, 1, true]);
  assert.equal(second.undo, 'Also undo the file change he made after it');
  assert.match(second.note, /What his commands changed stays/);
  const first = afterMessage(items, items[0], changes);
  assert.deepEqual([first.n, first.changes, first.unknown], [0, 3, 0]);
});
