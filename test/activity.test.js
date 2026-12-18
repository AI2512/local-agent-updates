// activity.test.js — the status line: what the task is doing, from the events,
// and the signals the model client sends while nothing can be shown yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createActivity, formatTime } from '../src/ui/activity.js';
import { activityText, activityFacts, createActivityView } from '../src/ui/activity-view.js';
import { createStreamParser, partialPath, throttleActivity } from '../src/core/model-stream.js';

installDom();

function clocked() {
  const clock = { at: 1000000 };
  return { clock, activity: createActivity({ now: () => clock.at }) };
}

test('nothing is shown before a run, and the first phase is starting', () => {
  const { activity } = clocked();
  assert.equal(activityText(activity.snapshot()), null);
  activity.apply({ type: 'thinking', text: 'late' }); // a late event of an ended run
  assert.equal(activityText(activity.snapshot()), null);
  activity.apply({ type: 'task-start' });
  assert.equal(activityText(activity.snapshot()).label, 'Starting');
});

test('a long read shows its share of what is not cached, a short one no number', () => {
  const { activity } = clocked();
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'activity', phase: 'reading', done: 60000, total: 100000, cached: 20000 });
  assert.deepEqual(activityText(activity.snapshot()), { label: 'Reading the conversation', more: '50%' });
  activity.apply({ type: 'activity', phase: 'reading', done: 99000, total: 100000, cached: 98500 });
  assert.equal(activityText(activity.snapshot()).more, '');
});

test('writing a file says which one and how much', () => {
  const { activity } = clocked();
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'activity', phase: 'writing', name: 'write_file', path: 'src\\game\\player.gd', chars: 4200, pieces: 10 });
  assert.deepEqual(activityText(activity.snapshot()), { label: 'Writing player.gd', more: '4.2 KB' });
  activity.apply({ type: 'activity', phase: 'writing', name: 'run_command', path: null, chars: 10, pieces: 3 });
  assert.equal(activityText(activity.snapshot()).label, 'Writing a command');
});

test('steps, time, speed and the card are the facts; a hot card is marked', () => {
  const { clock, activity } = clocked();
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'tool-start', callId: 'c1', name: 'run_command', args: '{"command":"dir"}' });
  assert.equal(activityText(activity.snapshot()).label, 'Running a command');
  for (let i = 0; i < 120; i++) { clock.at += 40; activity.apply({ type: 'thinking', text: 'x' }); }
  const facts = activityFacts(activity.snapshot(), { ok: true, temperature: 88, memoryUsed: 6758, memoryTotal: 8151, slowed: false });
  assert.deepEqual(facts.map((f) => f.text), ['1 step', '5 s', '25 tokens/s', '88 °C']);
  assert.equal(facts[3].hot, true);
  assert.match(facts[3].title, /6\.6 of 8\.0 GB/);
  // Without an answer from the card nothing is shown about it.
  assert.equal(activityFacts(activity.snapshot(), { ok: false }).length, 3);
});

test('a finished run says how long it took; a stopped one says nothing', () => {
  const { clock, activity } = clocked();
  activity.apply({ type: 'task-start' });
  clock.at += 4 * 60000;
  activity.apply({ type: 'task-end', reason: 'done' });
  clock.at += 60000;
  assert.equal(activityText(activity.snapshot()).label, 'Done in 4 min');
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'task-end', reason: 'stopped' });
  assert.equal(activityText(activity.snapshot()), null);
});

test('times read like a person says them', () => {
  assert.equal(formatTime(400), '1 s');
  assert.equal(formatTime(59000), '59 s');
  assert.equal(formatTime(5 * 60000), '5 min');
  assert.equal(formatTime(2 * 3600000), '2 h');
  assert.equal(formatTime(10 * 3600000 + 7 * 60000), '10 h 7 min');
});

test('the line keeps its mark while only the numbers change', () => {
  const root = new FakeElement('div');
  const view = createActivityView(root);
  const { activity } = clocked();
  view.render(activity.snapshot(), null);
  assert.equal(root.hidden, true);
  activity.apply({ type: 'task-start' });
  activity.apply({ type: 'activity', phase: 'reading', done: 10000, total: 100000, cached: 0 });
  view.render(activity.snapshot(), null);
  const dots = findAll(root, 'activity-mark')[0].childNodes[0];
  activity.apply({ type: 'activity', phase: 'reading', done: 50000, total: 100000, cached: 0 });
  view.render(activity.snapshot(), null);
  assert.equal(findAll(root, 'activity-mark')[0].childNodes[0], dots);
  assert.equal(findAll(root, 'activity-more')[0].textContent, '50%');
  assert.equal(findAll(root, 'activity-fill')[0].style.transform, 'scaleX(0.500)');
});

test('the stream reports reading and writing next to the normal events', () => {
  const events = [];
  const doing = [];
  const parser = createStreamParser((event) => events.push(event), (info) => doing.push(info));
  const line = (o) => parser.push(new TextEncoder().encode(`data: ${JSON.stringify(o)}\n\n`));
  line({ choices: [{ delta: { role: 'assistant' } }], prompt_progress: { total: 1000, cache: 200, processed: 400, time_ms: 5 } });
  line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'write_file', arguments: '{"path":"src/a b.js","content":"' } }] } }] });
  line({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
  parser.push(new TextEncoder().encode('data: [DONE]\n'));
  parser.end();
  assert.deepEqual(doing, [
    { phase: 'reading', done: 400, total: 1000, cached: 200 },
    { phase: 'writing', name: 'write_file', path: 'src/a b.js', chars: 32, pieces: 1 },
  ]);
  assert.deepEqual(events, ['done', 'tool_call']);
});

test('the path is read from arguments that are still arriving', () => {
  assert.equal(partialPath('{"path":"C:\\\\x\\\\y.gd","content":"abc'), 'C:\\x\\y.gd');
  assert.equal(partialPath('{"path":"src/un'), null);
  assert.equal(partialPath('{"content":"a \\"path\\": \\"no"}'), null);
});

test('activity comes at most every 250 ms, a new kind at once', () => {
  let at = 0;
  const got = [];
  const push = throttleActivity((i) => got.push(i.n), () => at);
  push({ phase: 'reading', n: 1 });
  at = 100; push({ phase: 'reading', n: 2 });
  at = 120; push({ phase: 'writing', name: 'x', n: 3 });
  at = 400; push({ phase: 'writing', name: 'x', n: 4 });
  assert.deepEqual(got, [1, 3, 4]);
});
