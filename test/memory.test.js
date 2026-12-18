// memory.test.js — what went wrong in the long runs of 2026-12-15: summaries
// that were refused or two sentences long, a conversation that switched between
// two forms so the model read everything again at every step, and screenshots
// that changed it from the start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/core/context.js';
import { closeOpenCalls, stripOldReasoning } from '../src/core/context-fit.js';
import { SUMMARY_REQUEST, summaryRequest } from '../src/core/summary.js';
import { addToolPictures, PICTURE_LEAD } from '../src/core/tool-pictures.js';

const user = (content) => ({ role: 'user', content });
const step = (i, { think = 0, result = 600 } = {}) => [
  { role: 'assistant', content: `step ${i}`, ...(think ? { reasoning_content: 't'.repeat(think) } : {}), tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'run_command', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: `c${i}`, content: `result ${i}\n${'r'.repeat(result)}` },
];
const picture = () => ({ role: 'user', content: [{ type: 'text', text: PICTURE_LEAD }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] });

function model(answers) {
  const calls = [];
  return { calls, chat: async (request) => { calls.push(request); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; return a === null ? { ok: false, reason: 'x' } : { ok: true, message: { content: a }, usage: null }; } };
}

function valid(messages) {
  const answered = new Set(messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
  for (const m of messages) for (const c of m.tool_calls || []) assert.ok(answered.has(c.id), `call ${c.id} has no result`);
  assert.ok(!(messages.at(-1).role === 'assistant' && messages.at(-1).tool_calls), 'the server refuses a request that ends with a tool call');
}

test('the summary request ends with the request itself and has no open call, wherever the split falls', () => {
  const all = [user('Do it'), ...step(1), ...step(2), ...step(3)];
  for (let split = 1; split <= all.length; split++) {
    const request = summaryRequest(all, split, null);
    assert.equal(request[0].role, 'system');
    assert.deepEqual(request.at(-1), user(SUMMARY_REQUEST));
    valid(request);
  }
});

test('the summary request: pictures and thinking stay out, long results keep both ends, an earlier summary replaces its part', () => {
  const long = { role: 'tool', tool_call_id: 'c2', content: `START${'x'.repeat(9000)}END` };
  const all = [user('Goal'), ...step(1, { think: 50 }), picture(), step(2)[0], long, ...step(3)];
  const text = JSON.stringify(summaryRequest(all, all.length, null));
  assert.ok(!text.includes('tttt') && !text.includes('image_url'));
  assert.match(text, /START.*characters left out.*END/);
  const next = summaryRequest(all, all.length, { text: 'OLD SUMMARY', coveredCount: 4 });
  assert.deepEqual(next.slice(1, 3).map((m) => m.content), ['Goal', '[Summary of the work before this]\nOLD SUMMARY']);
  assert.ok(!JSON.stringify(next).includes('result 1'));
  valid(next);
});

test('a summary is asked for without long thinking, and its reading is shown', async () => {
  const events = [];
  const m = model(['S']);
  const inner = m.chat;
  m.chat = async (request) => { request.onActivity({ phase: 'reading', done: 5, total: 10, cached: 0 }); return inner(request); };
  const context = createContext({ model: m, limit: 1200, reserve: 200, onEvent: (e) => events.push(e) });
  await context.fit([user('x'), ...Array.from({ length: 20 }, (_, i) => step(i)).flat()]);
  assert.equal(m.calls[0].effort, 'low');
  assert.deepEqual(events.filter((e) => e.type === 'activity'), [{ type: 'activity', phase: 'shortening' }, { type: 'activity', phase: 'shortening', done: 5, total: 10 }]);
});

// How much of the last request the next one starts with, in messages.
async function run(context, all, steps, options) {
  let last = null;
  let changed = 0;
  for (let i = 0; i < steps; i++) {
    const { messages, used } = await context.fit(all, {});
    valid(messages);
    if (last !== null && !last.every((m, k) => JSON.stringify(m) === JSON.stringify(messages[k]))) changed++;
    last = messages;
    assert.ok(used <= 18000, `${used} is over the budget`);
    all.push(...step(`n${i}`, options));
  }
  return changed;
}

test('the conversation sent changes only when the budget is passed, not at every step', async () => {
  for (const answers of [['A summary of the work so far.'], [null]]) {
    const m = model(answers);
    const context = createContext({ model: m, limit: 22000, reserve: 4000 });
    const changed = await run(context, [user('Work through the night')], 600, { think: 900, result: 900 });
    assert.ok(changed <= 110, `${changed} of 600 steps were read again (${answers[0] ? 'with' : 'without'} summaries)`);
    assert.ok(m.calls.length >= 2 && m.calls.length <= 25, `${m.calls.length} summary requests`);
  }
});

test('when no summary can be made, he is told that something is missing, and keeps the older summary', async () => {
  const m = model(['FIRST SUMMARY', null]);
  const context = createContext({ model: m, limit: 1200, reserve: 200 });
  const all = [user('Goal'), ...Array.from({ length: 20 }, (_, i) => step(i)).flat()];
  assert.match((await context.fit(all)).messages[0].content, /FIRST SUMMARY/);
  all.push(...Array.from({ length: 30 }, (_, i) => step(`b${i}`)).flat());
  const second = (await context.fit(all)).messages;
  assert.match(second[0].content, /FIRST SUMMARY[\s\S]*older part of this conversation was removed/);
  assert.ok(second.some((x) => x.content === 'Goal'));
  const again = createContext({ model: m, limit: 1200, reserve: 200, saved: context.toJSON() });
  assert.deepEqual((await again.fit(all)).messages, second);
  assert.equal(m.calls.length, 2, 'it is not asked for again at the next step');
});

test('Stop during a summary leaves the memory as it was', async () => {
  const controller = new AbortController();
  const context = createContext({ model: { chat: async () => { controller.abort(); return { ok: false, stopped: true }; } }, limit: 1200, reserve: 200 });
  await context.fit([user('x'), ...Array.from({ length: 20 }, (_, i) => step(i)).flat()], { signal: controller.signal });
  assert.equal(context.toJSON().summary, null);
});

test('thinking that is not sent is not counted', async () => {
  const context = createContext({ model: model(['x']), limit: 10000, reserve: 1000 });
  const all = [user('a'), ...step(1, { think: 30000 }), user('b'), ...step(2, { think: 300 })];
  const fit = await context.fit(all);
  assert.equal(fit.shortened, false);
  assert.ok(fit.used < 1000, `${fit.used}`);
  assert.equal(fit.messages[1].reasoning_content, undefined);
  assert.equal(fit.messages[4].reasoning_content.length, 300);
  assert.equal(all[1].reasoning_content.length, 30000, 'the saved history keeps it');
});

test('a screenshot is no new turn: the thinking before it stays', () => {
  const all = [user('a'), ...step(1, { think: 10 }), picture(), ...step(2, { think: 10 })];
  assert.deepEqual(stripOldReasoning(all), all);
});

test('older screenshots go several at a time', () => {
  const history = [user('a')];
  const url = 'data:image/png;base64,AA==';
  const left = () => history.filter((m) => Array.isArray(m.content)).flatMap((m) => m.content).filter((p) => p.type === 'image_url').length;
  const counts = [];
  for (let i = 0; i < 10; i++) { addToolPictures(history, [url]); counts.push(left()); }
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6, 3, 4, 5, 6]);
});

test('a call without a result, after a crash, gets one', () => {
  const [call, result] = step(1);
  const two = { role: 'assistant', content: null, tool_calls: [{ id: 'a' }, { id: 'b' }] };
  const fixed = closeOpenCalls([user('x'), call, result, two, { role: 'tool', tool_call_id: 'a', content: 'ok' }, user('go on')]);
  assert.deepEqual(fixed.map((m) => m.tool_call_id || m.role), ['user', 'assistant', 'c1', 'assistant', 'a', 'b', 'user']);
  assert.match(fixed[5].content, /interrupted/);
  valid(fixed);
  const whole = [user('x'), call, result];
  assert.deepEqual(closeOpenCalls(whole), whole);
});
