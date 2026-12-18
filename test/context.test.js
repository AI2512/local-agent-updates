// Tests for context.js: the memory budget, the two shortening steps, the
// summary reuse and the saved state.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createContext } from '../src/core/context.js';

const REMOVED_NOTE = 'Removed to save memory. Run the tool again if you need it.';

// ---------------------------------------------------------------- helpers

function user(text) {
  return { role: 'user', content: text };
}

function call(id, name = 'read_file') {
  return { id, type: 'function', function: { name, arguments: '{}' } };
}

function assistant(calls, content = '') {
  const m = { role: 'assistant', content };
  if (calls) m.tool_calls = calls;
  return m;
}

function tool(id, text) {
  return { role: 'tool', tool_call_id: id, content: text };
}

function fakeModel(summaryText) {
  const calls = [];
  return {
    calls,
    chat: async ({ messages }) => {
      calls.push(messages);
      if (typeof summaryText === 'function') return summaryText(messages);
      if (summaryText === null) return { ok: false, reason: 'The model is offline.', stopped: false };
      return { ok: true, message: { role: 'assistant', content: summaryText }, usage: null, finishReason: 'stop' };
    },
  };
}

// user + `pairs` assistant/tool pairs (each result `size` chars) + a final
// assistant/tool pair with a small result.
function longHistory(pairs, size = 3000) {
  const messages = [user('Fix the bug.')];
  for (let i = 0; i < pairs; i++) {
    messages.push(assistant([call(`c${i}`)]));
    messages.push(tool(`c${i}`, 'x'.repeat(size)));
  }
  messages.push(assistant([call('last')]));
  messages.push(tool('last', 'done reading'));
  return messages;
}

function everyToolHasCall(messages) {
  const ids = new Set();
  for (const m of messages) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const c of m.tool_calls) ids.add(c.id);
    }
  }
  for (const m of messages) {
    if (m.role === 'tool') assert.ok(ids.has(m.tool_call_id), `tool result ${m.tool_call_id} has no call`);
  }
}

function requestChars(messages) {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
    if (Array.isArray(m.tool_calls)) chars += JSON.stringify(m.tool_calls).length;
  }
  return chars;
}

// ------------------------------------------------- below the limit

test('fit changes nothing below the limit', async () => {
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 600, reserve: 100 });
  const messages = [user('Fix the bug.'), assistant([call('c1')]), tool('c1', 'the file has 10 lines')];
  const fit = await context.fit(messages);
  assert.equal(fit.shortened, false);
  assert.deepEqual(fit.messages, messages);
  assert.ok(fit.used <= 500);
  assert.equal(model.calls.length, 0);
});

// ------------------------------------------------- shortening starts at 70%

test('shortening starts at 70% of the limit, not at limit minus reserve', async () => {
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 10000, reserve: 1000 });
  // About 8,800 estimated tokens: below the hard ceiling of 9,000 but above
  // 70% of the limit, so step 1 must apply.
  const messages = longHistory(12, 2100);
  const fit = await context.fit(messages);
  assert.equal(fit.shortened, true, '8,800 tokens pass 70% of 10,000');
  assert.equal(model.calls.length, 0, 'step 1 alone is enough');
  assert.ok(fit.used <= 9000);
  everyToolHasCall(fit.messages);
});

// ------------------------------------------------- step 1 alone

test('step 1 alone replaces tool results older than the last 6 and fits', async () => {
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 3800, reserve: 800 });
  const messages = longHistory(8, 1000);
  const fit = await context.fit(messages);
  assert.equal(fit.shortened, true);
  assert.equal(model.calls.length, 0, 'no summary request when step 1 is enough');

  const tools = fit.messages.filter((m) => m.role === 'tool');
  assert.equal(tools.length, 9);
  // The last 6 tool results stay word for word; the older ones are replaced.
  for (let i = 0; i < 3; i++) {
    assert.ok(tools[i].content.endsWith(REMOVED_NOTE), `tool ${i} was not replaced`);
    assert.ok(tools[i].content.length < 300);
  }
  for (let i = 3; i < 8; i++) assert.equal(tools[i].content, 'x'.repeat(1000));
  assert.equal(tools[8].content, 'done reading');
  assert.ok(fit.used <= 3000);
  everyToolHasCall(fit.messages);
});

// ------------------------------------------------- both steps

test('step 1 is not enough, so the model summarizes the older part', async () => {
  const model = fakeModel('Goal: fix the bug. Decisions: none yet. Files changed: none. Left: read the source.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const fit = await context.fit(messages);

  assert.equal(fit.shortened, true);
  assert.equal(model.calls.length, 1, 'exactly one summary request');
  assert.equal(model.calls[0][0].role, 'system');
  assert.match(model.calls[0][0].content, /Summarize/i);
  // The summary message comes first, then the person's message and the last 6.
  assert.match(fit.messages[0].content, /^\[Summary of the earlier conversation\]/);
  assert.equal(fit.messages[1].content, 'Fix the bug.');
  assert.equal(fit.messages[fit.messages.length - 1].content, 'done reading');
  assert.ok(fit.used <= 1000, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
});

test('the summary is reused on the next step, not requested again', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const first = await context.fit(messages);
  assert.equal(model.calls.length, 1);
  assert.equal(first.shortened, true);

  // The agent adds a reply and a new turn; the limit is passed again.
  messages.push(assistant(null, 'I read the files.'));
  messages.push(user('Now fix it.'));
  const second = await context.fit(messages);
  assert.equal(second.shortened, true);
  assert.equal(model.calls.length, 1, 'the saved summary is reused');
  assert.match(second.messages[0].content, /^\[Summary of the earlier conversation\]/);
  assert.equal(second.messages[1].content, 'Fix the bug.');
  assert.ok(second.used <= 1000);
});

// ------------------------------------------------- messages after a summary

test('messages that came after the summary are not lost', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const first = await context.fit(messages);
  assert.equal(model.calls.length, 1);

  // Eight small call/result pairs arrive after the summary was made.
  for (let i = 0; i < 8; i++) {
    messages.push(assistant([call(`m${i}`)]));
    messages.push(tool(`m${i}`, `MID${i} result`));
  }
  const second = await context.fit(messages);
  assert.equal(model.calls.length, 1, 'the summary is reused, no new request');
  for (let i = 0; i < 8; i++) {
    assert.ok(
      second.messages.some((m) => m.role === 'tool' && m.content === `MID${i} result`),
      `MID${i} was lost`
    );
  }
  everyToolHasCall(second.messages);
});

test('a new summary is asked for when the limit is passed again', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const first = await context.fit(messages);
  assert.equal(model.calls.length, 1);

  // Forty large pairs arrive after the summary; the reused summary cannot
  // hold them, so a new summary must be asked for.
  for (let i = 0; i < 40; i++) {
    messages.push(assistant([call(`b${i}`)]));
    messages.push(tool(`b${i}`, 'z'.repeat(2000)));
  }
  const second = await context.fit(messages);
  assert.equal(model.calls.length, 2, 'a new summary was requested');
  assert.equal(second.shortened, true);
  assert.match(second.messages[0].content, /^\[Summary of the earlier conversation\]/);
  // The last 6 messages are kept word for word, so the newest result is last;
  // the old tail ('done reading') is now inside the summary.
  const last = second.messages[second.messages.length - 1];
  assert.equal(last.role, 'tool');
  assert.equal(last.tool_call_id, 'b39');
  assert.ok(
    !second.messages.some((m) => m.role === 'tool' && m.content === 'done reading'),
    'the old tail should be covered by the new summary'
  );
  assert.ok(second.used <= 1000, `used is ${second.used}`);
  everyToolHasCall(second.messages);
});

// ------------------------------------------------- save and load

test('saving and loading gives the same result', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const before = await context.fit(messages);

  const json = context.toJSON();
  assert.equal(json.summary.text, 'Goal: fix the bug.');
  assert.ok(json.summary.coveredCount > 0);

  const model2 = fakeModel('a different summary');
  const context2 = createContext({ model: model2, limit: 1200, reserve: 200, saved: json });
  const after = await context2.fit(messages);
  assert.deepEqual(after.messages, before.messages);
  assert.equal(after.used, before.used);
  assert.equal(model2.calls.length, 0, 'the loaded summary is reused');
});

test('recordUsage corrects the estimate ratio', () => {
  const context = createContext({ model: fakeModel('x'), limit: 1000, reserve: 100 });
  const sent = [user('a'.repeat(300))];
  context.recordUsage(sent, { prompt_tokens: 200, completion_tokens: 5 });
  // 304 chars / 3 = ~101 tokens estimated, the server said 200.
  const json = context.toJSON();
  assert.ok(json.ratio > 1.5 && json.ratio < 2.5, `ratio is ${json.ratio}`);
});

// ------------------------------------------------- failed summary

test('a failed summary request keeps going with step 1 and drops the oldest pairs', async () => {
  const model = fakeModel(null);
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const fit = await context.fit(messages);

  assert.equal(model.calls.length, 1, 'the summary was tried');
  assert.equal(fit.shortened, true);
  assert.ok(fit.used <= 1000, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
  // The oldest pairs are gone, the newest stay, and the person's request
  // survives: only calls and their results are dropped.
  assert.equal(fit.messages[fit.messages.length - 1].content, 'done reading');
  // He is told that something is missing; the person's message follows word for word.
  assert.match(fit.messages[0].content, /older part of this conversation was removed/);
  assert.equal(fit.messages[1].content, 'Fix the bug.');
  assert.ok(fit.messages.length < messages.length);
});

// ------------------------------------------------- ten large results

test('ten large results from one reply are cut down to fit', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 2000, reserve: 200 });
  const calls = [];
  for (let i = 0; i < 10; i++) calls.push(call(`big${i}`));
  const messages = [user('Fix the bug.'), assistant(calls)];
  for (let i = 0; i < 10; i++) messages.push(tool(`big${i}`, 'y'.repeat(5000)));

  const fit = await context.fit(messages);
  assert.equal(fit.shortened, true);
  assert.ok(fit.used <= 1800, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
  // The call is kept, so all ten of its results stay with it.
  assert.equal(fit.messages.filter((m) => m.role === 'tool').length, 10);
  // The largest results were cut and say how much.
  const cut = fit.messages.filter((m) => m.role === 'tool' && /characters cut to save memory/.test(m.content));
  assert.ok(cut.length >= 1, 'at least one result says how much was cut');
  for (const m of cut) assert.ok(m.content.length < 5000);
});

test('a reply that calls update_plan and read_file together keeps both results', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = [
    user('Fix the bug.'),
    assistant([call('p1', 'update_plan'), call('r1', 'read_file')]),
    tool('p1', 'Plan saved.'),
    tool('r1', 'x'.repeat(600)),
  ];
  for (let i = 0; i < 5; i++) {
    messages.push(assistant([call(`c${i}`)]));
    messages.push(tool(`c${i}`, 'x'.repeat(600)));
  }
  messages.push(assistant([call('last')]));
  messages.push(tool('last', 'done reading'));

  const fit = await context.fit(messages);
  assert.equal(fit.shortened, true);
  const ids = fit.messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
  assert.ok(ids.includes('p1'), 'the plan result stayed');
  assert.ok(ids.includes('r1'), 'the read_file result stayed with its call');
  everyToolHasCall(fit.messages);
});

// ------------------------------------------------- the summary request fits

test('the summary request itself fits in the memory', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 2000, reserve: 200 });
  const calls = [];
  for (let i = 0; i < 10; i++) calls.push(call(`big${i}`));
  const messages = [user('Fix the bug.'), assistant(calls)];
  for (let i = 0; i < 10; i++) messages.push(tool(`big${i}`, 'y'.repeat(12000)));

  const fit = await context.fit(messages);
  assert.equal(model.calls.length, 1);
  // The request the app sent must fit: at most limit - reserve by the
  // estimate (12,000-char results would be far above it).
  assert.ok(requestChars(model.calls[0]) <= 1800 * 3, `the summary request was ${requestChars(model.calls[0])} chars`);
  assert.ok(fit.used <= 1800, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
});

// ------------------------------------------------- pairing after shortening

test('a kept tool result keeps its call after shortening', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 1200, reserve: 200 });
  const messages = longHistory(20, 600);
  const fit = await context.fit(messages);
  // Every tool result in the output has its call, and the last turn is whole.
  everyToolHasCall(fit.messages);
  const lastAssistant = fit.messages[fit.messages.length - 2];
  assert.ok(Array.isArray(lastAssistant.tool_calls));
  assert.equal(fit.messages[fit.messages.length - 1].tool_call_id, lastAssistant.tool_calls[0].id);
});

// ------------------------------------------------- fixedText

test('fixedText is counted in every estimate and in used', async () => {
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 10000, reserve: 1000, fixedText: 'x'.repeat(3000) });
  const messages = [user('Fix the bug.'), assistant([call('c1')]), tool('c1', 'the file has 10 lines')];
  const fit = await context.fit(messages);
  assert.equal(fit.shortened, false);
  // Without fixedText this would be about 43 tokens; 3,000 chars add about
  // 1,000 tokens.
  assert.ok(fit.used > 1000, `used is ${fit.used}`);
});

test('recordUsage counts fixedText in the correction', () => {
  const context = createContext({ model: fakeModel('x'), limit: 1000, reserve: 100, fixedText: 'x'.repeat(300) });
  const sent = [user('a'.repeat(300))];
  context.recordUsage(sent, { prompt_tokens: 400 });
  // (300 + 304) / 3 = ~201 tokens estimated, the server said 400.
  const json = context.toJSON();
  assert.ok(json.ratio > 1.5 && json.ratio < 2.5, `ratio is ${json.ratio}`);
});

test('a realistic correction does not make a short talk look long', async () => {
  const fixedText = 'x'.repeat(7500);
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 10000, reserve: 1000, fixedText });
  const messages = [user('Fix the bug.'), assistant([call('c1')]), tool('c1', 'the file has 10 lines')];
  const fit = await context.fit(messages);
  // The server counts the fixed text too: about 2,500 tokens for it plus the
  // few tokens of the messages.
  context.recordUsage(fit.messages, { prompt_tokens: 2510, completion_tokens: 20 });
  const second = await context.fit(messages);
  assert.equal(second.shortened, false, 'a short talk stays short after the correction');
  assert.equal(model.calls.length, 0);
});

test('a long talk is still shortened with the fixed part counted', async () => {
  const model = fakeModel('summary');
  const context = createContext({ model, limit: 10000, reserve: 1000, fixedText: 'x'.repeat(7500) });
  // About 4,900 tokens of messages plus about 2,500 fixed: above 70%.
  const messages = longHistory(7, 2000);
  const fit = await context.fit(messages);
  assert.equal(fit.shortened, true);
  assert.equal(model.calls.length, 0, 'step 1 alone is enough');
  assert.ok(fit.used <= 9000);
  everyToolHasCall(fit.messages);
});

// ------------------------------------------------- large assistant messages

function allArgsAreJsonObjects(messages) {
  for (const m of messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
    for (const c of m.tool_calls) {
      const parsed = JSON.parse(c.function.arguments);
      assert.ok(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
        `arguments of ${c.id} are not a JSON object`);
    }
  }
}

test('the summary request fits when assistant messages carry whole files', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 10000, reserve: 1000 });
  // The older part is large because of the assistant messages alone: 900
  // characters of text each, plus write_file calls that carry whole files.
  const messages = [user('Fix the bug.')];
  for (let i = 0; i < 40; i++) {
    const args = JSON.stringify({ path: `src/f${i}.js`, content: 'w'.repeat(800) });
    messages.push({
      role: 'assistant',
      content: 'a'.repeat(900),
      tool_calls: [{ id: `w${i}`, type: 'function', function: { name: 'write_file', arguments: args } }],
    });
    messages.push(tool(`w${i}`, 'r'.repeat(700)));
  }
  const fit = await context.fit(messages);
  assert.equal(model.calls.length, 1, 'a summary was requested');
  // The request the app sent must fit: at most limit - reserve by the
  // estimate (one token per three characters).
  assert.ok(requestChars(model.calls[0]) <= 9000 * 3,
    `the summary request was ${requestChars(model.calls[0])} chars`);
  // The cut arguments stay a JSON object, so the server does not answer 500.
  allArgsAreJsonObjects(model.calls[0]);
  assert.ok(fit.used <= 9000, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
});

test('long assistant text alone is cut in the summary request', async () => {
  const model = fakeModel('Goal: fix the bug.');
  const context = createContext({ model, limit: 10000, reserve: 1000 });
  const messages = [user('Fix the bug.')];
  for (let i = 0; i < 40; i++) {
    messages.push(assistant([call(`c${i}`)], 'a'.repeat(900)));
    messages.push(tool(`c${i}`, 'x'.repeat(400)));
  }
  const fit = await context.fit(messages);
  assert.equal(model.calls.length, 1, 'a summary was requested');
  assert.ok(requestChars(model.calls[0]) <= 9000 * 3,
    `the summary request was ${requestChars(model.calls[0])} chars`);
  assert.ok(fit.used <= 9000, `used is ${fit.used}`);
  everyToolHasCall(fit.messages);
  // The person's message survives in the request.
  assert.ok(model.calls[0].some((m) => m.role === 'user' && m.content === 'Fix the bug.'));
});

test('step 1 keeps its place between steps, so the model reads only what is new', async () => {
  const context = createContext({ model: fakeModel('x'), limit: 20000, reserve: 2000 });
  const messages = longHistory(16, 3000);
  const first = await context.fit(messages, {});
  assert.equal(first.shortened, true);
  messages.push(assistant([call('n1')]), tool('n1', 'y'.repeat(600)));
  const second = await context.fit(messages, {});
  // Everything sent before comes back word for word, followed by the new step.
  assert.deepEqual(second.messages.slice(0, first.messages.length), first.messages);
  assert.equal(second.messages.length, first.messages.length + 2);
  assert.ok(second.used <= 18000);
});

test('step 1 moves on when the budget is passed again', async () => {
  const context = createContext({ model: fakeModel('x'), limit: 20000, reserve: 2000 });
  const messages = longHistory(16, 3000);
  const first = await context.fit(messages, {});
  const cutBefore = first.messages.filter((m) => m.role === 'tool' && m.content.includes(REMOVED_NOTE)).length;
  for (let i = 0; i < 14; i++) messages.push(assistant([call(`n${i}`)]), tool(`n${i}`, 'y'.repeat(3000)));
  const later = await context.fit(messages, {});
  assert.ok(later.used <= 18000, `${later.used} is over the budget`);
  assert.ok(later.messages.filter((m) => m.role === 'tool' && m.content.includes(REMOVED_NOTE)).length > cutBefore);
});
