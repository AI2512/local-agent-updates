// thinking.test.js — Smart thinking, replies that were cut off, files in parts,
// and the rule for a run nobody watches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgent } from '../src/core/agent.js';
import { createModel } from '../src/core/model.js';
import { openChanges } from '../src/core/changes.js';
import { createThinking, needsThought } from '../src/core/thinking.js';
import { AWAY_RULE, LOCK_RULE, lockFor } from '../src/main/folder-lock.js';

const call = (id, args = '{"path":"a"}', name = 'read_file') => ({ ok: true, finishReason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: args } }] } });
const text = (content, finishReason = 'stop') => ({ ok: true, finishReason, message: { role: 'assistant', content } });

function run(replies, { effort = 'auto', outcomes = [], saved = 0 } = {}) {
  const asked = [];
  let i = 0;
  let k = 0;
  const agent = createAgent({
    taskId: 't', systemPrompt: 's', tools: [], effort, access: 'edit', getSavedChanges: () => saved,
    model: { chat: async (request) => { asked.push(request); return replies[Math.min(i++, replies.length - 1)]; } },
    runTool: async () => outcomes[k++] || { text: 'ok', failed: false },
    context: { fit: async (messages) => ({ messages: messages.slice(), used: 1, shortened: false }), recordUsage() {} },
  });
  return agent.send([], 'go').then((result) => ({ asked, result }));
}

test('Smart: deep at the start, after a failure and in a review that goes on, shorter in between; the depth itself never changes', async () => {
  const bad = { text: 'The command finished with exit code 1.\nFAIL', failed: false };
  const ok = { text: 'The command finished with exit code 0.', failed: false };
  const { asked } = await run(
    [call('1'), call('2'), call('3'), call('4'), call('5'), text('Done.'), call('6'), text('Reviewed.')],
    { outcomes: [ok, ok, bad, ok, ok, ok], saved: 1 },
  );
  assert.deepEqual(asked.map((a) => a.thinkingLimit), [null, null, 3000, null, 3000, 3000, 3000, null]);
  assert.deepEqual([...new Set(asked.map((a) => a.effort))], ['xhigh']);
});

test('the review: off with the switch, also in the middle of a run, and once when it is on', async () => {
  const asks = async (review) => {
    let i = 0;
    const replies = [call('1'), text('Done.'), text('It is done.')];
    const seen = [];
    const agent = createAgent({
      taskId: 't', systemPrompt: 's', tools: [], effort: 'auto', access: 'edit', getSavedChanges: () => 1, review,
      model: { chat: async (request) => { seen.push(request.messages.at(-1).content); return replies[Math.min(i++, 2)]; } },
      runTool: async () => ({ text: 'ok', failed: false }),
      context: { fit: async (messages) => ({ messages: messages.slice(), used: 1, shortened: false }), recordUsage() {} },
    });
    const result = await agent.send([], 'go');
    return [seen.filter((c) => /decide whether your work needs a review/.test(c)).length, result.detail];
  };
  assert.deepEqual(await asks(true), [1, 'It is done.']);
  assert.deepEqual(await asks(false), [0, 'Done.']);
  assert.deepEqual(await asks(() => true), [1, 'It is done.']);
  let on = true;
  assert.deepEqual(await asks(() => { const now = on; on = false; return !now; }), [0, 'Done.']);
});

test('the other depths send no limit', async () => {
  const { asked } = await run([call('1'), call('2'), call('3'), text('x')], { effort: 'high' });
  assert.deepEqual(asked.map((a) => [a.effort, a.thinkingLimit]), Array(4).fill(['high', null]));
  const t = createThinking();
  assert.deepEqual(t.next('xhigh'), { effort: 'xhigh', limit: null });
  assert.equal(needsThought({ text: 'The command finished with exit code 0.\nexit code 1 in the text', failed: false }), false);
  assert.equal(needsThought({ text: 'x', failed: true }), true);
});

test('the limit reaches the server only when there is one', async () => {
  const bodies = [];
  const model = createModel({ baseUrl: 'http://x', fetch: async (_url, options) => { bodies.push(JSON.parse(options.body)); return { status: 500, text: async () => '' }; } });
  await model.chat({ messages: [], thinkingLimit: 3000 });
  await model.chat({ messages: [], thinkingLimit: null });
  assert.equal(bodies[0].thinking_budget_tokens, 3000);
  assert.equal('thinking_budget_tokens' in bodies[1], false);
});

test('an answer that was cut off goes on instead of ending the task', async () => {
  const { asked, result } = await run([text('The first half', 'length'), text('and the rest.')]);
  assert.equal(asked.length, 2);
  assert.match(asked[1].messages.at(-1).content, /cut off/);
  assert.equal(result.reason, 'done');
  // It does not go on for ever.
  const stuck = await run([text('again', 'length')]);
  assert.ok(stuck.asked.length <= 5);
});

test('a call that was cut off does not run, and he hears how to send a long file', async () => {
  const cut = { ...call('1', '{"path":"big.gd","content":"extends No', 'write_file'), finishReason: 'length' };
  const { asked, result } = await run([cut, text('ok')], { outcomes: [{ text: 'RAN', failed: false }] });
  const answer = asked[1].messages.find((m) => m.role === 'tool').content;
  assert.match(answer, /did not run.*append/s);
  assert.equal(result.reason, 'done');
  // A call that came through whole runs even when the reply ended at the limit.
  const whole = await run([{ ...call('1'), finishReason: 'length' }, text('ok')], { outcomes: [{ text: 'RAN', failed: false }] });
  assert.equal(whole.asked[1].messages.find((m) => m.role === 'tool').content, 'RAN');
});

test('write_file with append adds to the file, makes a new one, and can be undone', async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'append-')));
  const changes = await openChanges({ dataDir: path.join(tmp, 'data') });
  const root = path.join(tmp, 'p');
  await fs.mkdir(root);
  const write = async (content) => { const r = await changes.proposeWrite({ taskId: 't', root, path: 'a.gd', content, append: true }); assert.equal(r.ok, true, r.reason); await changes.apply(r.change.id); return r.change; };
  await write('one\r\n');
  const second = await write('two\n');
  assert.equal(await fs.readFile(path.join(root, 'a.gd'), 'utf8'), 'one\r\ntwo\r\n');
  assert.equal(second.kind, 'edit');
  await changes.undo(second.id);
  assert.equal(await fs.readFile(path.join(root, 'a.gd'), 'utf8'), 'one\r\n');
});

test('only a run without asking is told that nobody answers', async () => {
  const folderLock = { prepare: async () => ({ ok: true }), wrap: (x) => x };
  const lock = (commandsWithoutAsking) => lockFor({ folderLock, folder: { access: 'edit', path: 'C:\\x' }, taskId: 't', approvals: { allowsCommands: () => false }, getPreferences: () => ({ commandsWithoutAsking }), baseEnv: {} });
  assert.equal((await lock(false)).rule, LOCK_RULE);
  assert.equal((await lock(true)).rule, `${LOCK_RULE}\n\n${AWAY_RULE}`);
});
