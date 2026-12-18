// loop-guard.test.js — a reply that turns into a loop is cut off and dropped.
//
// Qwen4 once looped for hours on lines like "Let me write." "OK." "Emit." and
// never made the call. The guard notices such a loop in the thinking or the
// text, the model client cuts the reply off, the agent drops it and asks for
// the call, and a third loop in a row ends the task. Ordinary thinking, plans
// and answers are never taken for a loop. Every reply also has a token cap.

import test from 'node:test';
import assert from 'node:assert/strict';
import { isLooping, createLoopGuard } from '../src/core/loop-guard.js';
import { createModel } from '../src/core/model.js';
import { createAgent } from '../src/core/agent.js';

// The shape of the real loop: a cycle of short lines with small changes.
const CYCLE = ['Let me write.', 'OK.', 'Emit.', 'Let me go.', 'WRITING THE CALL.', 'OK.', 'Emit.', 'OK. Writing it.', 'Let me go.', 'Emit.', 'OK — emitting.', 'Going.', 'Let me run.', 'WRITING THE EDIT.'];
function loopText(cycles) {
  const out = ['Now let me save a short notes version, and then do the probes.'];
  for (let c = 0; c < cycles; c++) out.push(...CYCLE, c % 3 === 0 ? 'OK. The notes. Now.' : 'Emitting.');
  return out.join('\n\n');
}

const PROSE = Array.from({ length: 40 }, (_, i) => `Step ${i}: the parser reads the header of file ${i}, then checks whether the size field matches the bytes that follow, because a mismatch means the archive is damaged and we must stop before writing anything.`).join('\n');
const PLAN = Array.from({ length: 80 }, (_, i) => `${i + 1}. Check item ${i * 17 % 101} in the list`).join('\n');

test('the real loop is a loop', () => {
  assert.equal(isLooping(loopText(20)), true);
});

test('ordinary thinking, a long plan and a short repeat are not loops', () => {
  assert.equal(isLooping(PROSE), false);
  assert.equal(isLooping(PLAN), false);
  assert.equal(isLooping(loopText(2)), false, 'a few repeated lines are not enough');
  assert.equal(isLooping('OK.\n'.repeat(30)), false);
});

test('the guard notices the loop as it streams in small pieces, thinking and text apart', () => {
  const guard = createLoopGuard();
  const text = loopText(30);
  let at = -1;
  for (let i = 0; i < text.length; i += 7) {
    if (guard.push('thinking', text.slice(i, i + 7))) { at = i; break; }
  }
  assert.ok(at > 0, 'the loop was noticed');
  assert.ok(at < text.length, 'before the end of the stream');
  const other = createLoopGuard();
  for (let i = 0; i < PROSE.length; i += 50) assert.equal(other.push('text', PROSE.slice(i, i + 50)), false);
});

// ---------------------------------------------------------------- model client

function streamOf(chunks, cancelled) {
  const encoder = new TextEncoder();
  let i = 0;
  return {
    getReader() {
      return {
        async read() { return i < chunks.length ? { done: false, value: encoder.encode(chunks[i++]) } : { done: true, value: undefined }; },
        async cancel() { cancelled.count++; i = chunks.length; },
      };
    },
  };
}
const sse = (delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

test('the model client cuts a looping reply off, says so, and caps every reply', async () => {
  const cancelled = { count: 0 };
  const sentBodies = [];
  const pieces = loopText(60).match(/[\s\S]{1,40}/g).map((t) => sse({ reasoning_content: t }));
  const fetch = async (_url, init) => {
    sentBodies.push(JSON.parse(init.body));
    return { status: 200, body: streamOf([...pieces, sse({ content: 'never reached' })], cancelled) };
  };
  const model = createModel({ baseUrl: 'http://x', fetch });
  const result = await model.chat({ messages: [{ role: 'user', content: 'go' }] });
  assert.equal(result.ok, false);
  assert.equal(result.looped, true);
  assert.match(result.reason, /repeating/);
  assert.equal(cancelled.count, 1, 'the connection was closed, which stops the model');
  assert.ok(!String(result.message.content || '').includes('never reached'));
  assert.equal(typeof sentBodies[0].max_tokens, 'number');
  assert.ok(sentBodies[0].max_tokens >= 16384);
});

test('the model client leaves an ordinary reply alone', async () => {
  const fetch = async () => ({ status: 200, body: streamOf([sse({ reasoning_content: PROSE }), sse({ content: 'Done.' }), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`, 'data: [DONE]\n\n'], { count: 0 }) });
  const model = createModel({ baseUrl: 'http://x', fetch });
  const result = await model.chat({ messages: [{ role: 'user', content: 'go' }] });
  assert.equal(result.ok, true);
  assert.equal(result.message.content, 'Done.');
});

// ---------------------------------------------------------------- agent

function agentWith(replies) {
  const seen = [];
  let n = 0;
  const model = { chat: async ({ messages }) => { seen.push(messages); return replies[Math.min(n++, replies.length - 1)]; } };
  const agent = createAgent({
    taskId: 't1', model, runTool: async () => ({ text: 'ok', failed: false }), systemPrompt: 'SYS', tools: [], access: 'read',
    context: { fit: async (m) => ({ messages: m.slice(), used: 1, shortened: false }), recordUsage: () => {} },
  });
  return { agent, seen };
}
const looped = { ok: false, looped: true, reason: 'looped', stopped: false, message: { role: 'assistant', content: null, reasoning_content: 'Let me write.\nOK.\nEmit.' } };
const done = { ok: true, message: { role: 'assistant', content: 'Done.' } };

test('the agent drops a looped reply and asks for the call, then goes on', async () => {
  const { agent, seen } = agentWith([looped, done]);
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
  assert.ok(!JSON.stringify(result.messages).includes('Emit.'), 'the looped text is not in the history');
  const second = seen[1];
  assert.match(second[second.length - 1].content, /loop/);
  assert.equal(result.messages.filter((m) => m.role === 'user').length, 1, 'the nudge is not saved');
});

test('three loops in a row end the task with a clear reason; a good reply resets the count', async () => {
  const stuck = agentWith([looped, looped, looped, done]);
  const ended = await stuck.agent.send([], 'go');
  assert.equal(ended.reason, 'error');
  assert.match(ended.detail, /loop 3 times/);

  const call = { ok: true, message: { role: 'assistant', content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 'list_files', arguments: '{}' } }] } };
  const recovers = agentWith([looped, looped, call, looped, looped, done]);
  const fine = await recovers.agent.send([], 'go');
  assert.equal(fine.reason, 'done');
});
