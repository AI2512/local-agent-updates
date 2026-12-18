// step-limit.test.js — no 60-step limit while "Run commands without asking" is on.
//
// A task normally ends with "limit" after 60 steps and asks to continue. With
// the switch on and the folder lock working, it keeps going until it is done
// or stopped. The switch is read at every step, so turning it off brings the
// limit back; without a working lock the limit stays.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createAgent } from '../src/core/agent.js';
import { lockFor } from '../src/main/folder-lock.js';
import { createController } from '../src/main/controller.js';

// ---------------------------------------------------------------- agent

const planCall = { ok: true, message: { role: 'assistant', content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 'update_plan', arguments: '{"steps":[]}' } }] }, usage: null };
const done = { ok: true, message: { role: 'assistant', content: 'Done.' }, usage: null };

function agentWith(stepsBeforeDone, noStepLimit) {
  let calls = 0;
  const model = { chat: async () => (calls++ < stepsBeforeDone ? planCall : done) };
  const agent = createAgent({
    taskId: 't1',
    model,
    runTool: async () => ({ text: 'ok', failed: false }),
    systemPrompt: 'SYS',
    tools: [],
    context: { fit: async (m) => ({ messages: m.slice(), used: 1, shortened: false }), recordUsage: () => {} },
    access: 'read',
    noStepLimit,
  });
  return { agent, calls: () => calls };
}

test('without noStepLimit the run still ends at 60 steps', async () => {
  const { agent, calls } = agentWith(100);
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'limit');
  assert.equal(calls(), 60);
});

test('noStepLimit lets the run go past 60 steps until it is done', async () => {
  const { agent, calls } = agentWith(150, () => true);
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
  assert.equal(calls(), 151);
});

test('noStepLimit is asked at every step: turning it off brings the limit back', async () => {
  // The switch goes off after 80 steps.
  let calls = () => 0;
  const made = agentWith(200, () => calls() < 80);
  calls = made.calls;
  const result = await made.agent.send([], 'go');
  assert.equal(result.reason, 'limit');
  assert.equal(calls(), 80);
});

// ---------------------------------------------------------------- lockFor

const noApprovals = { allowsCommands: () => false };

test('lockFor: no step limit only with the switch on and the lock working', async () => {
  const working = { prepare: async () => ({ ok: true }), wrap: (spec) => spec };
  let prefs = { commandsWithoutAsking: false };
  const lock = await lockFor({ folderLock: working, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: noApprovals, getPreferences: () => prefs, baseEnv: {} });
  assert.equal(lock.noStepLimit(), false);
  prefs = { commandsWithoutAsking: true };
  assert.equal(lock.noStepLimit(), true, 'the switch is read live');

  const broken = { prepare: async () => ({ ok: false, reason: 'no lock' }) };
  const failed = await lockFor({ folderLock: broken, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: noApprovals, getPreferences: () => ({ commandsWithoutAsking: true }), baseEnv: {} });
  assert.equal(failed.noStepLimit(), false, 'without a working lock the limit stays');

  const readOnly = await lockFor({ folderLock: working, folder: { path: 'D:\\p', access: 'read' }, taskId: 't1', approvals: noApprovals, getPreferences: () => ({ commandsWithoutAsking: true }), baseEnv: {} });
  assert.equal(readOnly.noStepLimit(), false, 'a read folder keeps the limit');
});

test('lockFor: "Allow all commands in this task" alone keeps the limit', async () => {
  const working = { prepare: async () => ({ ok: true }), wrap: (spec) => spec };
  const lock = await lockFor({ folderLock: working, folder: { path: 'D:\\p', access: 'edit' }, taskId: 't1', approvals: { allowsCommands: () => true }, getPreferences: () => ({}), baseEnv: {} });
  assert.equal(lock.options.allowsCommands(), true);
  assert.equal(lock.noStepLimit(), false);
});

// ---------------------------------------------------------------- the whole run

async function tmpDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function sse(chunks) {
  const encoder = new TextEncoder();
  return {
    getReader() {
      let i = 0;
      return {
        async read() { return i < chunks.length ? { done: false, value: encoder.encode(chunks[i++]) } : { done: true, value: undefined }; },
        async cancel() { i = chunks.length; },
      };
    },
  };
}

const planReply = [
  `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'update_plan', arguments: '{"steps":[]}' } }] } }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`,
  'data: [DONE]\n\n',
];
const doneReply = [
  `data: ${JSON.stringify({ choices: [{ delta: { content: 'Done.' } }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
  'data: [DONE]\n\n',
];

async function runSeventySteps(commandsWithoutAsking) {
  const base = await tmpDir('steplimit-');
  const projectDir = await tmpDir('steplimit-proj-');
  const tools = {};
  for (const name of ['node.exe', 'git.exe', 'start-model.bat']) {
    tools[name] = path.join(base, name);
    await fs.writeFile(tools[name], '');
  }
  const settingsFile = path.join(base, 'settings.json');
  await fs.writeFile(settingsFile, JSON.stringify({ nodePath: tools['node.exe'], nodeMajor: 26, gitPath: tools['git.exe'], modelStarter: tools['start-model.bat'], modelUrl: 'http://127.0.0.1:8080' }));
  let chats = 0;
  const fetch = async (url) => {
    if (String(url).endsWith('/health')) return { status: 200 };
    if (String(url).endsWith('/props')) return { status: 200, json: async () => ({ default_generation_settings: { n_ctx: 16384 } }) };
    chats++;
    return { status: 200, body: sse(chats <= 70 ? planReply : doneReply) };
  };
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 1;
    child.unref = () => {};
    setTimeout(() => child.emit('close', 0), 0);
    return child;
  };
  const folderLock = { prepare: async () => ({ ok: true }), wrap: (spec) => spec, status: () => ({ ok: true, reason: null }), reconcile: async () => {} };
  const controller = await createController({
    dataDir: path.join(base, 'data'), settingsFile, spawn, killTree: () => {},
    makeTempDir: () => tmpDir('steplimit-tmp-'), removeTempDir: (dir) => fs.rm(dir, { recursive: true, force: true }),
    fetch, execFile: () => Promise.resolve(''), baseEnv: { SystemRoot: 'C:\\Windows' },
    pickFolder: async () => ({ path: projectDir }), folderLock,
  });
  const events = [];
  controller.onEvent((event) => events.push(event));
  await controller.setPreferences({ commandsWithoutAsking });
  await controller.pickFolder();
  const added = await controller.addFolder({ access: 'edit', autoRun: true, review: false });
  assert.equal(added.ok, true, added.reason);
  const task = await controller.createTask(added.folder.id, 'Keep going');
  assert.equal(task.ok, true, task.reason);
  const start = Date.now();
  while (!events.some((e) => e.type === 'task-end') && Date.now() - start < 20000) await new Promise((r) => setTimeout(r, 10));
  return { ended: events.find((e) => e.type === 'task-end'), chats };
}

test('a whole run with the switch on goes past 60 steps to done', async () => {
  const run = await runSeventySteps(true);
  assert.ok(run.ended, 'the task ended');
  assert.equal(run.ended.reason, 'done');
});

test('a whole run with the switch off still stops at 60 steps', async () => {
  const run = await runSeventySteps(false);
  assert.ok(run.ended, 'the task ended');
  assert.equal(run.ended.reason, 'limit');
});
