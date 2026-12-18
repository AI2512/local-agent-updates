// memory-parts.test.js — a long saved history whose old summary was useless is
// summarized again, in parts, and nothing of it is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/core/context.js';
import { SUMMARY_REQUEST } from '../src/core/summary.js';

const LIMIT = 40000;
const steps = (from, to) => Array.from({ length: to - from }, (_, k) => from + k).flatMap((i) => [
  { role: 'assistant', content: `FACT-${i} ${'a'.repeat(900)}`, reasoning_content: 't'.repeat(3000), tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'x'.repeat(300) }) } }] },
  { role: 'tool', tool_call_id: `c${i}`, content: `result ${i}\n${'r'.repeat(5000)}` },
]);

function summarizer({ failAt = 0 } = {}) {
  const calls = [];
  return {
    calls,
    chat: async ({ messages }) => {
      calls.push(messages);
      const size = messages.reduce((n, m) => n + JSON.stringify(m).length, 0) / 3;
      assert.ok(size <= LIMIT, `a request of ${Math.round(size)} tokens does not fit`);
      assert.equal(messages.at(-1).content, SUMMARY_REQUEST);
      if (calls.length === failAt) return { ok: false };
      return { ok: true, message: { content: `S${calls.length}` } };
    },
  };
}

test('an old useless summary is made again from the whole saved history, in parts, without a gap', async () => {
  const model = summarizer();
  const all = [{ role: 'user', content: 'Work on the game' }, ...steps(0, 200), { role: 'user', content: 'go on' }];
  const context = createContext({ model, limit: LIMIT, reserve: 7500, saved: { ratio: 1, summary: { text: 'two sentences', coveredCount: 250 } } });
  const fit = await context.fit(all);
  assert.ok(model.calls.length >= 3 && model.calls.length <= 10, `${model.calls.length} parts`);
  const read = new Set(model.calls.flatMap((m) => [...JSON.stringify(m).matchAll(/FACT-(\d+)/g)].map((x) => Number(x[1]))));
  const kept = new Set([...JSON.stringify(fit.messages).matchAll(/FACT-(\d+)/g)].map((x) => Number(x[1])));
  for (let i = 0; i < 200; i++) assert.ok(read.has(i) || kept.has(i), `step ${i} is in no summary and not in the conversation`);
  model.calls.slice(1).forEach((messages, i) => assert.ok(messages.some((m) => String(m.content).endsWith(`[Summary of the work before this]\nS${i + 1}`)), `part ${i + 2} knows the one before`));
  assert.match(fit.messages[0].content, new RegExp(`S${model.calls.length}\\b`));
  assert.ok(!JSON.stringify(fit.messages).includes('two sentences'));
  assert.ok(fit.used <= LIMIT - 7500);
  // Saved now, it is used as it is.
  const again = summarizer();
  const next = createContext({ model: again, limit: LIMIT, reserve: 7500, saved: JSON.parse(JSON.stringify(context.toJSON())) });
  assert.deepEqual((await next.fit(all)).messages, fit.messages);
  assert.equal(again.calls.length, 0);
});

test('when a part fails he is told that something is missing', async () => {
  const context = createContext({ model: summarizer({ failAt: 2 }), limit: LIMIT, reserve: 7500 });
  const fit = await context.fit([{ role: 'user', content: 'Work' }, ...steps(0, 200)]);
  assert.match(fit.messages[0].content, /no summary of it could be made/);
  assert.equal(fit.messages[1].content, 'Work');
});
