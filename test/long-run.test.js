// long-run.test.js — a long run through the whole controller against a server
// that behaves like llama-server: it refuses a request that ends with a tool
// call or is bigger than its memory. No window. The memory must hold, summaries
// must be made and reach the model, and the saved task must stay complete.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createController } from '../src/main/controller.js';

const N_CTX = 16384;
const tokens = (body) => Math.ceil(JSON.stringify(body.messages).length / 3.4) + 1500;

function server() {
  const seen = { refused: [], summaries: 0, requests: 0, biggest: 0, sawSummary: false, changed: 0 };
  let last = null;
  const sse = (chunks) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 });
  const fetch = async (url, options = {}) => {
    if (url.endsWith('/health')) return new Response('{}', { status: 200 });
    if (url.endsWith('/props')) return new Response(JSON.stringify({ default_generation_settings: { n_ctx: N_CTX } }), { status: 200 });
    const body = JSON.parse(options.body);
    const end = body.messages.at(-1);
    const size = tokens(body);
    seen.requests += 1;
    seen.biggest = Math.max(seen.biggest, size);
    if (end.role === 'assistant' && end.tool_calls) { seen.refused.push('open call'); return new Response('{"error":{"message":"Cannot continue an assistant message that contains tool calls."}}', { status: 400 }); }
    if (size > N_CTX) { seen.refused.push(`too big: ${size}`); return new Response('{"error":{"message":"exceeds the available context size"}}', { status: 400 }); }
    const usage = { choices: [], usage: { prompt_tokens: size, completion_tokens: 10 } };
    if (!body.tools) {
      seen.summaries += 1;
      return sse([{ choices: [{ delta: { content: `SUMMARY ${seen.summaries}: the goal, what is done and what is next.` }, finish_reason: 'stop' }] }, usage]);
    }
    if (body.messages.some((m) => typeof m.content === 'string' && m.content.includes('SUMMARY '))) seen.sawSummary = true;
    const now = body.messages.map((m) => JSON.stringify(m));
    if (last !== null && !last.every((m, i) => m === now[i])) seen.changed += 1;
    last = now;
    if (seen.requests > 160) return sse([{ choices: [{ delta: { content: 'All done.' }, finish_reason: 'stop' }] }, usage]);
    const i = seen.requests;
    return sse([
      { choices: [{ delta: { reasoning_content: `thinking about step ${i} `.repeat(30) } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: `c${i}`, function: { name: 'read_file', arguments: JSON.stringify({ path: i % 3 ? 'small.txt' : 'big.txt' }) } }] }, finish_reason: 'tool_calls' }] },
      usage,
    ]);
  };
  return { seen, fetch };
}

test('a run of 160 steps stays inside the memory with summaries that are never refused', { timeout: 60000 }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'long-run-')));
  const root = path.join(tmp, 'project');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'small.txt'), 'small\n'.repeat(60));
  await fs.writeFile(path.join(root, 'big.txt'), 'a longer line of a bigger file\n'.repeat(160));
  const settingsFile = path.join(tmp, 'settings.json');
  // Any files that exist will do: nothing is started here.
  await fs.writeFile(settingsFile, JSON.stringify({ nodePath: process.execPath, nodeMajor: 26, gitPath: process.execPath, modelStarter: process.execPath, modelUrl: 'http://127.0.0.1:8080' }));
  const { seen, fetch } = server();
  const controller = await createController({
    dataDir: path.join(tmp, 'data'), settingsFile, fetch, spawn: () => { throw new Error('no commands here'); }, killTree: () => {},
    makeTempDir: async () => tmp, removeTempDir: async () => {}, execFile: (f, a, o, cb) => cb(new Error('no')), pickFolder: async () => ({ path: root }),
    folderLock: { prepare: async () => ({ ok: true }), wrap: (x) => x, status: () => ({ ok: true, reason: null }) },
  });
  await controller.pickFolder();
  const added = await controller.addFolder({ access: 'edit', autoRun: true, review: false });
  assert.equal(added.ok, true, added.reason);
  assert.equal((await controller.setPreferences({ commandsWithoutAsking: true })).ok, true);
  const ended = new Promise((resolve) => { controller.onEvent((e) => { if (e.type === 'task-end') resolve(e); }); });
  const folder = (await controller.getState()).folders[0];
  const created = await controller.createTask(folder.id, 'Read everything, many times.');
  assert.equal(created.ok, true, created.reason);
  const end = await ended;
  assert.equal(end.reason, 'done', end.detail);
  assert.deepEqual(seen.refused, []);
  assert.ok(seen.summaries >= 2, `${seen.summaries} summaries`);
  assert.equal(seen.sawSummary, true, 'the summary reached the model');
  assert.ok(seen.biggest <= N_CTX - 1500, `the biggest request was ${seen.biggest} of ${N_CTX}`);
  assert.ok(seen.changed < 60, `${seen.changed} of 160 requests changed what was read before`);
  const saved = (await controller.openTask(created.taskId)).task.data;
  assert.ok(saved.messages.length > 300, 'the saved task keeps everything');
  assert.match(saved.context.summary.text, /^SUMMARY/);
});
