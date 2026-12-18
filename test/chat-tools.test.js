// chat-tools.test.js — long conversations: the last part first, the search in one
// chat and in all of them, and what Qwen's pixel creature does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, FakeElement } from './helpers/fake-dom.js';
import { createOlder } from '../src/ui/older.js';
import { countIn, findInItems, snippet, textOf } from '../src/ui/search-text.js';
import { searchTasks } from '../src/core/task-search.js';
import { createCharacter, doingOf } from '../src/ui/character.js';
import { createActivity } from '../src/ui/activity.js';
import { createActivityView } from '../src/ui/activity-view.js';

installDom();

function older(following = true) {
  const scroll = new FakeElement('div');
  scroll.getBoundingClientRect = () => ({ top: 0 });
  scroll.append(new FakeElement('div'));
  Object.defineProperty(scroll, 'firstElementChild', { get: () => scroll.childNodes[0] });
  const world = { following, renders: 0, scroll };
  world.older = createOlder({ scroll, isFollowing: () => world.following, render: () => { world.renders += 1; } });
  return world;
}
const snap = (count, more = {}) => ({ storeId: 1, epoch: 1, items: Array.from({ length: count }, (_, i) => ({ id: `i${i}` })), ...more });

test('a long chat starts with its last 60 messages, a short one is whole', () => {
  const w = older();
  assert.deepEqual([w.older.cut(snap(20)).items.length, w.older.cut(snap(20)).hidden], [20, 0]);
  const long = w.older.cut(snap(500, { epoch: 2 }));
  assert.deepEqual([long.items.length, long.hidden, long.items[0].id], [60, 440, 'i440']);
});

test('scrolling up brings 60 more at a time, until the first one', () => {
  const w = older(false);
  w.older.cut(snap(150));
  w.scroll.scrollTop = 100;
  w.scroll.listeners.scroll.forEach((f) => f());
  assert.deepEqual([w.renders, w.older.cut(snap(150)).hidden], [1, 30]);
  w.scroll.listeners.scroll.forEach((f) => f());
  assert.equal(w.older.cut(snap(150)).hidden, 0);
  w.scroll.listeners.scroll.forEach((f) => f());
  assert.equal(w.renders, 2, 'nothing more to bring');
});

test('a long run lets go of its earliest messages, but never while the person reads above', () => {
  const w = older();
  w.older.cut(snap(60));
  assert.equal(w.older.cut(snap(170)).hidden, 0);
  assert.equal(w.older.cut(snap(190)).hidden, 130);
  const reading = older(false);
  reading.older.cut(snap(60));
  assert.equal(reading.older.cut(snap(400)).hidden, 0);
  reading.older.cut(snap(900, { epoch: 2 }));
  reading.older.include(300);
  assert.equal(reading.older.cut(snap(900, { epoch: 2 })).hidden, 290, 'the search can ask for any message');
});

test('words are found in what was written, answered and done, not in the thinking', () => {
  const items = [
    { id: 'a', kind: 'user', text: 'Fix the Camera' },
    { id: 'b', kind: 'agent', text: 'The camera is in camera.js', thinking: 'camera camera' },
    { id: 'c', kind: 'tool', args: { path: 'src/camera.js', n: 3 }, output: 'let x' },
    { id: 'd', kind: 'tool-group', items: [{ kind: 'tool', args: { path: 'a.js' }, output: 'CAMERA' }] },
    { id: 'e', kind: 'approval' },
  ];
  assert.deepEqual(findInItems(items, 'camera').map((f) => [f.index, f.count]), [[0, 1], [1, 2], [2, 1], [3, 1]]);
  assert.equal(textOf(items[4]), '');
  assert.equal(countIn('aaaa', 'aa'), 2);
  assert.equal(snippet(`${'x'.repeat(100)} here ${'y'.repeat(100)}`, 'here', 5), '…xxxx here yyyy…');
});

test('all chats: newest first, with the line around the first place', () => {
  const task = (id, title, messages) => ({ id, title, folderId: 'f', updatedAt: id, data: { messages } });
  const records = [
    task('3', 'Train scene', [{ role: 'user', content: 'Nothing here' }]),
    task('2', 'Other', [{ role: 'user', content: [{ type: 'text', text: 'Move the train to the left' }, { type: 'image_url', image_url: { url: 'data:train' } }] }, { role: 'assistant', content: '', reasoning_content: 'train', tool_calls: [{ function: { name: 'edit_file', arguments: '{"path":"train.js"}' } }] }]),
    task('1', 'Empty', null),
  ];
  assert.deepEqual(searchTasks(records, 'TRAIN').map((f) => [f.taskId, f.count, f.snippet]), [['3', 0, ''], ['2', 2, 'Move the train to the left']]);
  assert.deepEqual(searchTasks(records, 't'), [], 'one letter is everywhere');
});

test('he does what the task does', () => {
  const clock = { at: 1 };
  const activity = createActivity({ now: () => clock.at });
  const doing = (model = 'ready', wake = null) => doingOf({ activity: activity.snapshot(), wake, model });
  assert.equal(doing(), 'idle');
  assert.equal(doing('offline'), 'sleep');
  assert.equal(doing('offline', { phase: 'waking', ms: 1 }), 'wake');
  const steps = [['task-start', {}, 'start'], ['activity', { phase: 'reading', done: 1, total: 2, cached: 0 }, 'read'], ['thinking', { text: 'x' }, 'think'], ['text', { text: 'x' }, 'write'],
    ['tool-start', { name: 'run_command', args: '{}' }, 'run'], ['tool-start', { name: 'read_file', args: '{}' }, 'read'], ['tool-start', { name: 'edit_file', args: '{}' }, 'write'], ['approval', {}, 'ask'], ['task-end', { reason: 'done' }, 'done']];
  for (const [type, data, expected] of steps) {
    activity.apply({ type, ...data });
    assert.equal(doing(), expected, type);
  }
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'task-end', reason: 'error' });
  assert.equal(doing(), 'oops');
});

test('the line keeps him while the words change, and rests with him when nothing runs', () => {
  const root = new FakeElement('div');
  const view = createActivityView(root);
  const activity = createActivity({ now: () => 1 });
  view.render(activity.snapshot(), null);
  assert.equal(root.hidden, true);
  view.render(activity.snapshot(), null, null, { model: 'offline', resting: true });
  assert.equal(root.hidden, false);
  const qwen = root.childNodes[0].childNodes[0].childNodes[0];
  assert.match(qwen.getAttribute('class'), /is-sleep/);
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'thinking', text: 'x' });
  view.render(activity.snapshot(), { ok: true, temperature: 90, memoryUsed: 1, memoryTotal: 2 }, null, { night: true });
  assert.equal(root.childNodes[0].childNodes[0].childNodes[0], qwen);
  assert.equal(qwen.getAttribute('class'), 'qwen is-think hot night');
  const other = createCharacter(120);
  assert.equal(other.node.getAttribute('width'), '120');
});
