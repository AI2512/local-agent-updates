// controller.test.js — the Electron shell's controller, tested without
// Electron: the picker, the spawn, the fetch and the execFile are fakes.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createController } from '../src/main/controller.js';
import { openChanges } from '../src/core/changes.js';

// ---------------------------------------------------------------- helpers

async function tmpDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function makeSettings(dir) {
  const nodePath = path.join(dir, 'node.exe');
  const gitPath = path.join(dir, 'git.exe');
  const starter = path.join(dir, 'start-model.bat');
  await fs.writeFile(nodePath, '');
  await fs.writeFile(gitPath, '');
  await fs.writeFile(starter, '');
  const file = path.join(dir, 'settings.json');
  await fs.writeFile(file, JSON.stringify({
    nodePath,
    nodeMajor: 26,
    gitPath,
    modelStarter: starter,
    modelUrl: 'http://127.0.0.1:8080',
  }));
  return { file, nodePath, gitPath, starter };
}

function fakeSpawn(calls) {
  return (file, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    child.unref = () => {};
    calls.push({ file, args, options });
    setTimeout(() => child.emit('close', 0), 0);
    return child;
  };
}

function sseBody(chunks) {
  const encoder = new TextEncoder();
  return {
    getReader() {
      let i = 0;
      return {
        async read() {
          if (i < chunks.length) return { done: false, value: encoder.encode(chunks[i++]) };
          return { done: true, value: undefined };
        },
        async cancel() {
          i = chunks.length;
        },
      };
    },
  };
}

function toolCallReply(name, argsJson) {
  return [
    `data: ${JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: argsJson } }],
        },
      }],
    })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`,
    'data: [DONE]\n\n',
  ];
}

function textReply(text) {
  return [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n',
  ];
}

function fakeFetch(replies) {
  let chatCount = 0;
  return async (url) => {
    if (String(url).endsWith('/health')) return { status: 200 };
    if (String(url).endsWith('/props')) {
      return { status: 200, json: async () => ({ default_generation_settings: { n_ctx: 16384 } }) };
    }
    const reply = replies[Math.min(chatCount, replies.length - 1)];
    chatCount++;
    return { status: 200, body: sseBody(reply) };
  };
}

async function makeController(overrides = {}) {
  const base = await tmpDir('agent8-');
  const settings = await makeSettings(base);
  const spawnCalls = [];
  // The default picker answers with whatever holder.path holds.
  const holder = { path: null };
  const defaultPick = async () => (holder.path === null ? null : { path: holder.path });
  const controller = await createController({
    dataDir: path.join(base, 'data'),
    settingsFile: overrides.settingsFile || settings.file,
    spawn: fakeSpawn(spawnCalls),
    killTree: () => {},
    makeTempDir: () => tmpDir('agent8-tmp-'),
    removeTempDir: (dir) => fs.rm(dir, { recursive: true, force: true }),
    fetch: overrides.fetch || fakeFetch([textReply('Done.')]),
    execFile: () => Promise.resolve(''),
    baseEnv: { SystemRoot: 'C:\\Windows' },
    pickFolder: 'pickFolder' in overrides ? overrides.pickFolder : defaultPick,
  });
  return { controller, base, settings, spawnCalls, holder };
}

function collectEvents(controller) {
  const events = [];
  controller.onEvent((event) => events.push(event));
  return events;
}

async function waitFor(events, type, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find((event) => event.type === type);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`No ${type} event arrived.`);
}

async function waitForCount(events, type, count, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.filter((event) => event.type === type);
    if (found.length >= count) return found[found.length - 1];
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Fewer than ${count} ${type} events arrived.`);
}

// Every question reaches the window as exactly one "approval" event, and it
// carries the approvalId that decide takes.
function approvalEvents(events) {
  return events.filter((event) => event.type === 'approval' && event.approvalId);
}

async function waitForApproval(events, count = 1) {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const found = approvalEvents(events);
    if (found.length >= count) return found[found.length - 1];
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Fewer than ${count} approval events arrived.`);
}

// A folder with the given options, added through the picker.
async function addFolderWithPick(controller, projectDir, options, holder) {
  holder.path = projectDir;
  const picked = await controller.pickFolder();
  assert.ok(picked && picked.path === projectDir, 'the picker returns { path }');
  const added = await controller.addFolder(options);
  assert.equal(added.ok, true, added.reason);
  return added.folder;
}

// ---------------------------------------------------------------- tests

test('argument checks refuse bad ids, messages and options', async () => {
  const projectDir = await tmpDir('agent8-proj-');
  const { controller, holder } = await makeController();
  const events = collectEvents(controller);

  // No folder picked yet.
  const noPick = await controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(noPick.ok, false);
  assert.match(noPick.reason, /pick a folder/i);

  const folder = await addFolderWithPick(controller, projectDir, { access: 'edit', autoRun: false }, holder);

  // createTask.
  const badFolder = await controller.createTask('no-folder', 'Do something');
  assert.equal(badFolder.ok, false);
  assert.match(badFolder.reason, /folder/i);
  const emptyText = await controller.createTask(folder.id, '   ');
  assert.equal(emptyText.ok, false);
  assert.match(emptyText.reason, /message/i);

  // createTask creates the task and starts it with the first message.
  const created = await controller.createTask(folder.id, 'Fix the bug');
  assert.equal(created.ok, true);
  assert.equal(typeof created.taskId, 'string');

  // send and resume.
  const noTask = await controller.send('no-task', 'Hello');
  assert.equal(noTask.ok, false);
  assert.match(noTask.reason, /task/i);
  const emptyMessage = await controller.send(created.taskId, '  ');
  assert.equal(emptyMessage.ok, false);
  assert.match(emptyMessage.reason, /empty/i);
  const resumeBad = await controller.resume('no-task');
  assert.equal(resumeBad.ok, false);

  // stop.
  const stopBad = await controller.stop('no-task');
  assert.equal(stopBad.ok, false);
  assert.match(stopBad.reason, /not running/i);
  const stopNoId = await controller.stop(42);
  assert.equal(stopNoId.ok, false);

  // decide with an unknown approval id.
  const decideBad = await controller.decide('no-such-approval', { allowed: true });
  assert.equal(decideBad.ok, false);
  assert.match(decideBad.reason, /waiting/i);
  const decideNoId = await controller.decide('', {});
  assert.equal(decideNoId.ok, false);
  const decideBadOptions = await controller.decide('no-such-approval', 'yes');
  assert.equal(decideBadOptions.ok, false);

  // folders and tasks.
  const updateBad = await controller.updateFolder('no-folder', { access: 'read' });
  assert.equal(updateBad.ok, false);
  const removeBad = await controller.removeFolder('no-folder');
  assert.equal(removeBad.ok, false);
  const openBad = await controller.openTask('no-task');
  assert.equal(openBad.ok, false);
  const removeTaskBad = await controller.removeTask('no-task');
  assert.equal(removeTaskBad.ok, false);
  // An unknown task has no changes, so undoing them succeeds with nothing done.
  const undoTaskBad = await controller.undoTask('no-task');
  assert.equal(undoTaskBad.ok, true);
  assert.deepEqual(undoTaskBad.undone, []);
  const updateBadOptions = await controller.updateFolder(folder.id, 'read');
  assert.equal(updateBadOptions.ok, false);
  const undoBad = await controller.undoChange('no-change');
  assert.equal(undoBad.ok, false);

  // The run started by createTask ends in the background.
  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, created.taskId);
  assert.equal(ended.reason, 'done');

  // getState answers.
  const state = await controller.getState();
  assert.equal(state.model, 'ready');
  assert.equal(state.settings.ok, true);
  assert.equal(state.folders.length, 1);
  assert.equal(state.tasks.length, 1);
  assert.deepEqual(state.running, []);
  assert.ok(events.length >= 0);
});

test('createTask starts the run in the background and answers with the task id', async () => {
  const dirA = await tmpDir('agent8-start-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('All done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const created = await controller.createTask(folder.id, 'Run git status');
  assert.equal(created.ok, true);
  assert.equal(typeof created.taskId, 'string');

  // The run goes on in the background: the approval arrives as an event and
  // the answer did not wait for it.
  const approval = await waitForApproval(events);
  assert.equal(approval.taskId, created.taskId);
  assert.equal(approval.request.kind, 'command');
  assert.equal(approval.request.command, 'git status');

  const decided = await controller.decide(approval.approvalId, { allowed: false });
  assert.equal(decided.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, created.taskId);
  assert.equal(ended.reason, 'done');

  const saved = await controller.openTask(created.taskId);
  assert.equal(saved.task.status, 'done');
});

test('one task runs at a time; approvals, decide twice and unknown ids', async () => {
  const dirA = await tmpDir('agent8-a-');
  const dirB = await tmpDir('agent8-b-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('All done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folderA = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const folderB = await addFolderWithPick(controller, dirB, { access: 'read', autoRun: true }, holder);

  // The first createTask starts the run, which blocks on the approval.
  const task1 = await controller.createTask(folderA.id, 'Run git status');
  assert.equal(task1.ok, true);
  const approval = await waitForApproval(events);
  assert.equal(approval.taskId, task1.taskId);

  // The second task waits in line while the model is busy; out of the line, its
  // message stays in its conversation.
  const task2 = await controller.createTask(folderB.id, 'Something else');
  assert.deepEqual([task2.ok, task2.queued], [true, 1]);
  assert.deepEqual((await controller.getState()).queue, [task2.taskId]);
  assert.equal((await controller.leaveLine(task2.taskId)).ok, true);
  const left = await controller.openTask(task2.taskId);
  assert.deepEqual(left.task.data.messages, [{ role: 'user', content: 'Something else' }]);
  assert.equal(left.task.status, 'stopped');

  // A message to the running task waits for his next step.
  const same = await controller.send(task1.taskId, 'Again');
  assert.deepEqual([same.ok, same.waiting], [true, true]);
  assert.equal((await controller.openTask(task1.taskId)).waiting[0].text, 'Again');

  // The waiting approval is visible in the state.
  const busy = await controller.getState();
  assert.equal(busy.approvals.length, 1);
  assert.equal(busy.approvals[0].approvalId, approval.approvalId);

  // An unknown approval id fails.
  const unknown = await controller.decide('bogus-id', { allowed: true });
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /waiting/i);

  // The decision resolves the task, and a second decide fails.
  const first = await controller.decide(approval.approvalId, { allowed: false });
  assert.equal(first.ok, true);
  const again = await controller.decide(approval.approvalId, { allowed: false });
  assert.equal(again.ok, false);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, task1.taskId);
  assert.equal(ended.reason, 'done');

  const state = await controller.getState();
  assert.deepEqual(state.running, []);
  const saved = await controller.openTask(task1.taskId);
  assert.equal(saved.task.status, 'done');
  assert.ok(Array.isArray(saved.task.data.messages));
  assert.ok(saved.task.data.context && typeof saved.task.data.context === 'object');
  // He read it after the step that was going on, before his answer.
  assert.deepEqual(saved.task.data.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'user', 'assistant']);
  assert.equal(saved.task.data.messages[3].content, 'Again');
  assert.deepEqual(saved.waiting, []);
});

test('two sends at the same moment: one starts, the other waits', async () => {
  const dirA = await tmpDir('agent8-ca-');
  const dirB = await tmpDir('agent8-cb-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folderA = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const folderB = await addFolderWithPick(controller, dirB, { access: 'edit', autoRun: false }, holder);

  // Task 1 starts and blocks on the approval, then it is stopped.
  const task1 = await controller.createTask(folderA.id, 'First');
  await waitForApproval(events);

  // Stop task 1 so both tasks are idle, then send to both at once.
  const stopped = await controller.stop(task1.taskId);
  assert.equal(stopped.ok, true);
  await waitFor(events, 'task-end');

  const task2 = await controller.createTask(folderB.id, 'Second');
  assert.equal(task2.ok, true);
  await waitForCount(events, 'task-end', 2);

  const [r1, r2] = await Promise.all([
    controller.send(task1.taskId, 'Go'),
    controller.send(task2.taskId, 'Go'),
  ]);
  assert.deepEqual([r1.ok, r1.queued, r2.ok, r2.queued], [true, undefined, true, 1], 'one starts, the other waits in line');

  // The one in line starts by itself when the first is done.
  await waitForCount(events, 'task-end', 4);
  assert.deepEqual(events.filter((e) => e.type === 'task-end').slice(2).map((e) => e.taskId), [task1.taskId, task2.taskId]);

  // Two sends to the same task at once: one starts, the other is read in the same run.
  const [s1, s2] = await Promise.all([
    controller.send(task1.taskId, 'Again'),
    controller.send(task1.taskId, 'Again'),
  ]);
  assert.deepEqual([s1.ok, s2.ok, s2.waiting], [true, true, true]);
  await waitForCount(events, 'task-end', 5);
});

test('the task is saved after every step, not only at the end', async () => {
  const dirA = await tmpDir('agent8-save-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      toolCallReply('run_command', '{"command": "git diff"}'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Two commands');

  // The first command blocks on the approval.
  await waitForApproval(events);
  const first = approvalEvents(events)[0];
  const decided = await controller.decide(first.approvalId, { allowed: true });
  assert.equal(decided.ok, true);

  // The second command blocks; by then the saved task holds the conversation
  // of the first step, not the one from before the run.
  const second = await waitForApproval(events, 2);
  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.status, 'running');
  const messages = saved.task.data.messages;
  const toolResults = messages.filter((m) => m.role === 'tool');
  assert.equal(toolResults.length, 1, 'the first tool result is saved');
  assert.match(toolResults[0].content, /exit code 0/);
  assert.ok(messages.some((m) => m.role === 'assistant' && Array.isArray(m.tool_calls)));

  const decided2 = await controller.decide(second.approvalId, { allowed: true });
  assert.equal(decided2.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'done');
  const final = await controller.openTask(task.taskId);
  assert.equal(final.task.status, 'done');
  assert.equal(final.task.data.messages.filter((m) => m.role === 'tool').length, 2);
  // Two questions, two approval events: one per question, each with its id.
  const asked = events.filter((e) => e.type === 'approval');
  assert.equal(asked.length, 2);
  assert.equal(asked[0].approvalId, first.approvalId);
  assert.equal(asked[1].approvalId, second.approvalId);
});

test('a double click on Allow is answered once', async () => {
  const dirA = await tmpDir('agent8-dbl-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Run git status');
  const approval = await waitForApproval(events);

  const [a, b] = await Promise.all([
    controller.decide(approval.approvalId, { allowed: true }),
    controller.decide(approval.approvalId, { allowed: true }),
  ]);
  const oks = [a, b].filter((r) => r.ok);
  const refusals = [a, b].filter((r) => !r.ok);
  assert.equal(oks.length, 1, 'exactly one decide answers');
  assert.equal(refusals.length, 1);
  assert.match(refusals[0].reason, /waiting/i);

  const decided = events.filter((e) => e.type === 'approval-decided' && e.approvalId === approval.approvalId);
  assert.equal(decided.length, 1, 'approval-decided is sent once');

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'done');
});

test('removing a folder during a task stops the task first', async () => {
  const dirA = await tmpDir('agent8-a-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([toolCallReply('run_command', '{"command": "git status"}')]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Run git status');
  const approval = await waitForApproval(events);

  const removed = await controller.removeFolder(folder.id);
  assert.equal(removed.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, task.taskId);
  assert.equal(ended.reason, 'stopped');

  const state = await controller.getState();
  assert.deepEqual(state.running, []);
  assert.deepEqual(state.folders, []);
  // The stopped task leaves no approval behind.
  assert.deepEqual(state.approvals, []);
  // The removed folder cannot take a new task.
  const orphan = await controller.createTask(folder.id, 'New task');
  assert.equal(orphan.ok, false);
  // The stopped task cannot start again either: its folder is gone.
  const again = await controller.send(task.taskId, 'Again');
  assert.equal(again.ok, false);
  assert.match(again.reason, /folder/i);
  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.status, 'stopped');
  assert.ok(approval.approvalId);
});

test('setting a folder to read stops a running task there', async () => {
  const dirA = await tmpDir('agent8-a-');
  const dirB = await tmpDir('agent8-b-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([toolCallReply('run_command', '{"command": "git status"}')]),
  });
  const events = collectEvents(controller);

  const folderA = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const folderB = await addFolderWithPick(controller, dirB, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folderA.id, 'Run git status');
  await waitForApproval(events);

  const updated = await controller.updateFolder(folderA.id, { access: 'read' });
  assert.equal(updated.ok, true);
  assert.equal(updated.folder.access, 'read');

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'stopped');
  const state = await controller.getState();
  assert.deepEqual(state.running, []);
  assert.equal(state.folders.length, 2);
  assert.ok(folderB.id);
});

test('no call accepts a folder path from the window', async () => {
  const projectDir = await tmpDir('agent8-proj-');
  const otherDir = await tmpDir('agent8-other-');
  const { controller } = await makeController({ pickFolder: async () => ({ path: projectDir }) });

  // The picker gives the path; addFolder takes only the options.
  const picked = await controller.pickFolder();
  assert.ok(picked && picked.path === projectDir);

  // A "path" inside the options is ignored: the remembered pick is used.
  const added = await controller.addFolder({ access: 'edit', autoRun: true, path: otherDir });
  assert.equal(added.ok, true, added.reason);
  const real = await fs.realpath(projectDir);
  assert.equal(added.folder.path.toLowerCase(), real.toLowerCase());
  assert.equal(added.folder.name, path.basename(real));

  // The pick is used up; adding again needs a new pick.
  const again = await controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(again.ok, false);
  assert.match(again.reason, /pick a folder/i);

  // A cancelled pick remembers nothing.
  const cancelled = await makeController({ pickFolder: async () => null });
  const none = await cancelled.controller.pickFolder();
  assert.equal(none, null);
  const addAfterCancel = await cancelled.controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(addAfterCancel.ok, false);
  assert.match(addAfterCancel.reason, /pick a folder/i);
});

test('startModel opens the batch file in its own minimized window', async () => {
  const { controller, settings, spawnCalls } = await makeController();

  const started = await controller.startModel();
  assert.equal(started.ok, true);
  assert.equal(spawnCalls.length, 1);

  const call = spawnCalls[0];
  assert.equal(call.file, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(call.args, ['/d', '/s', '/c', `"start "" /min "${settings.starter}""`]);
  assert.equal(call.options.windowsVerbatimArguments, true);
  assert.equal(call.options.detached, true);
  assert.equal(call.options.env.QWEN_NO_BROWSER, '1');
});

test('the empty folder exists in the data folder', async () => {
  const { controller, base } = await makeController();
  const stat = await fs.stat(path.join(base, 'data', 'empty'));
  assert.ok(stat.isDirectory());
  assert.deepEqual(await fs.readdir(path.join(base, 'data', 'empty')), []);
  assert.ok(controller);
});

test('a stop that arrives while the run is starting waits for the task to end', async () => {
  const dirA = await tmpDir('agent8-early-');
  const { controller, holder } = await makeController();
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'First message');
  await waitFor(events, 'task-end');

  // Send and stop at the same moment: the stop arrives while the run is
  // still being set up, before the agent loop has started.
  const [sent, stopped] = await Promise.all([
    controller.send(task.taskId, 'Go'),
    controller.stop(task.taskId),
  ]);
  assert.equal(sent.ok, true);
  assert.equal(stopped.ok, true);

  // The stop answered only after the task had ended: the second task-end is
  // already in the events and the saved task says stopped.
  const ends = events.filter((e) => e.type === 'task-end');
  assert.equal(ends.length, 2);
  assert.equal(ends[1].reason, 'stopped');
  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.status, 'stopped');
});

test('two createTask calls at the same moment: one runs, one waits in line', async () => {
  const dirA = await tmpDir('agent8-cta-');
  const dirB = await tmpDir('agent8-ctb-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folderA = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const folderB = await addFolderWithPick(controller, dirB, { access: 'edit', autoRun: false }, holder);

  const [c1, c2] = await Promise.all([
    controller.createTask(folderA.id, 'One'),
    controller.createTask(folderB.id, 'Two'),
  ]);
  // Both exist; one runs and the other waits in line.
  assert.deepEqual([c1.ok, c2.ok].concat([c1, c2].filter((r) => r.queued === 1).length), [true, true, 1]);
  const [winner, waiting] = c1.queued ? [c2.taskId, c1.taskId] : [c1.taskId, c2.taskId];
  const state = await controller.getState();
  assert.deepEqual([state.running, state.queue, state.tasks.length], [[winner], [waiting], 2]);

  // After Stop the line waits for the person; "Start next" goes on.
  await waitForApproval(events);
  await controller.stop(winner);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual([(await controller.getState()).queuePaused, events.filter((e) => e.type === 'task-start').length], [true, 1]);
  assert.equal((await controller.startLine()).ok, true);
  const ended = await waitForCount(events, 'task-end', 2);
  assert.deepEqual([ended.taskId, ended.reason], [waiting, 'done']);
});

test('startModel reports a spawn that fails', async () => {
  const base = await tmpDir('agent8-spawn-');
  const settings = await makeSettings(base);
  const controller = await createController({
    dataDir: path.join(base, 'data'),
    settingsFile: settings.file,
    spawn: () => { throw new Error('Access denied'); },
    killTree: () => {},
    makeTempDir: () => tmpDir('agent8-tmp-'),
    removeTempDir: (dir) => fs.rm(dir, { recursive: true, force: true }),
    fetch: fakeFetch([textReply('Done.')]),
    execFile: () => Promise.resolve(''),
    baseEnv: { SystemRoot: 'C:\\Windows' },
  });
  const started = await controller.startModel();
  assert.equal(started.ok, false);
  assert.match(started.reason, /Access denied/);
});

test('accept all in this task saves later changes without asking', async () => {
  const projectDir = await tmpDir('agent8-accept-');
  await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src', 'app.js'), 'const a = 1;\nconst b = 2;\n');

  const edit = (oldText, newText) => toolCallReply('edit_file', JSON.stringify({
    path: 'src/app.js', old_text: oldText, new_text: newText,
  }));
  const { controller, holder, base } = await makeController({
    fetch: fakeFetch([
      edit('const a = 1;', 'const a = 10;'),
      edit('const b = 2;', 'const b = 20;'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, projectDir, { access: 'edit', autoRun: true }, holder);
  const task = await controller.createTask(folder.id, 'Fix the constants');
  const approval = await waitForApproval(events);
  assert.equal(approval.request.kind, 'change');

  const decided = await controller.decide(approval.approvalId, { allowed: true, acceptAll: true });
  assert.equal(decided.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'done');

  // The second change was saved without a second question.
  const asked = approvalEvents(events);
  assert.equal(asked.length, 1);

  const changes = await openChanges({ dataDir: path.join(base, 'data') });
  const list = changes.list(task.taskId);
  assert.equal(list.length, 2);
  assert.ok(list.every((c) => c.status === 'applied'));
  const content = await fs.readFile(path.join(projectDir, 'src', 'app.js'), 'utf8');
  assert.equal(content, 'const a = 10;\nconst b = 20;\n');

  // The model was told both changes were saved, not that they failed.
  const saved = await controller.openTask(task.taskId);
  const toolResults = saved.task.data.messages.filter((m) => m.role === 'tool');
  assert.equal(toolResults.length, 2);
  for (const result of toolResults) {
    assert.match(result.content, /was saved/);
    assert.doesNotMatch(result.content, /was not saved/);
  }
});

test('a failed accept all puts the approval back on the waiting list', async () => {
  const projectDir = await tmpDir('agent8-aafail-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('write_file', JSON.stringify({ path: 'b.txt', content: 'two\n' })),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, projectDir, { access: 'edit', autoRun: true }, holder);
  const task = await controller.createTask(folder.id, 'Write a file');
  const approval = await waitForApproval(events);
  assert.equal(approval.request.kind, 'change');

  // The file appears on disk after the change was proposed, so saving it
  // fails and accept all cannot finish.
  await fs.writeFile(path.join(projectDir, 'b.txt'), 'mine\n');

  const failed = await controller.decide(approval.approvalId, { allowed: true, acceptAll: true });
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /Accept all failed/);
  assert.doesNotMatch(failed.reason, /undefined/);

  // The approval is back on the waiting list, not lost.
  const state = await controller.getState();
  assert.equal(state.approvals.length, 1);

  // Answered again without accept all, the save still fails, but the
  // approval is answered: a failed save is a normal result for the model.
  const again = await controller.decide(approval.approvalId, { allowed: true });
  assert.equal(again.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'done');

  // Answering the failed accept-all again does not raise a second question:
  // the window still has the one approval event it received.
  const asked = events.filter((e) => e.type === 'approval');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].approvalId, approval.approvalId);

  const saved = await controller.openTask(task.taskId);
  const toolResults = saved.task.data.messages.filter((m) => m.role === 'tool');
  assert.equal(toolResults.length, 1);
  assert.match(toolResults[0].content, /was not saved/);
});

test('resume continues a stopped task', async () => {
  const dirA = await tmpDir('agent8-resume-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('Continued.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Run git status');
  await waitForApproval(events);

  const stopped = await controller.stop(task.taskId);
  assert.equal(stopped.ok, true);
  const firstEnd = await waitFor(events, 'task-end');
  assert.equal(firstEnd.reason, 'stopped');

  const resumed = await controller.resume(task.taskId);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.taskId, task.taskId);
  const ended = await waitForCount(events, 'task-end', 2);
  assert.equal(ended.reason, 'done');

  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.status, 'done');
});

test('removing a task during a run stops it', async () => {
  const dirA = await tmpDir('agent8-rmtask-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([toolCallReply('run_command', '{"command": "git status"}')]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Run git status');
  await waitForApproval(events);

  const removed = await controller.removeTask(task.taskId);
  assert.equal(removed.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'stopped');

  const state = await controller.getState();
  assert.deepEqual(state.running, []);
  assert.deepEqual(state.tasks, []);
});

test('wrong settings still open the app and show the reason', async () => {
  const missing = path.join(await tmpDir('agent8-badcfg-'), 'no-settings.json');
  const { controller, holder } = await makeController({ settingsFile: missing });

  const state = await controller.getState();
  assert.equal(state.model, 'offline');
  assert.equal(state.settings.ok, false);
  assert.ok(typeof state.settings.reason === 'string' && state.settings.reason !== '');

  // The app still works: a folder can be added and a task created.
  const dir = await tmpDir('agent8-badproj-');
  holder.path = dir;
  await controller.pickFolder();
  const added = await controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(added.ok, true);

  // createTask is refused because the settings are wrong, and no empty task
  // is left behind.
  const task = await controller.createTask(added.folder.id, 'Run something');
  assert.equal(task.ok, false);
  assert.equal(task.reason, state.settings.reason);
  const after = await controller.getState();
  assert.equal(after.tasks.length, 0);

  const started = await controller.startModel();
  assert.equal(started.ok, false);

  // Without a picker there is nothing to pick.
  const noPicker = await makeController({ pickFolder: undefined });
  assert.equal(await noPicker.controller.pickFolder(), null);
});

test('each question reaches the window as exactly one approval event with the approvalId decide takes', async () => {
  const dirA = await tmpDir('agent8-oneev-');
  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('run_command', '{"command": "git status"}'),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Run git status');
  const approval = await waitForApproval(events);

  // The one event carries everything the window needs: the approvalId that
  // decide takes, the task, the call and the question itself.
  assert.equal(typeof approval.approvalId, 'string');
  assert.equal(approval.taskId, task.taskId);
  assert.equal(typeof approval.callId, 'string');
  assert.equal(approval.request.kind, 'command');
  assert.equal(approval.request.command, 'git status');

  // The window answers the event it saw, and the answer works.
  const decided = await controller.decide(approval.approvalId, { allowed: false });
  assert.equal(decided.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, task.taskId);
  assert.equal(ended.reason, 'done');

  // After the run, the question produced exactly one approval event: no
  // second copy without an approvalId that the window could not answer.
  const all = events.filter((e) => e.type === 'approval');
  assert.equal(all.length, 1);
  assert.equal(all[0].approvalId, approval.approvalId);
});

test('openTask answers with the task and its changes', async () => {
  const projectDir = await tmpDir('agent8-open-');
  await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src', 'app.js'), 'const a = 1;\n');

  const { controller, holder } = await makeController({
    fetch: fakeFetch([
      toolCallReply('edit_file', JSON.stringify({
        path: 'src/app.js', old_text: 'const a = 1;', new_text: 'const a = 10;',
      })),
      textReply('Done.'),
    ]),
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, projectDir, { access: 'edit', autoRun: true }, holder);
  const task = await controller.createTask(folder.id, 'Fix the constant');
  const approval = await waitForApproval(events);
  assert.equal(approval.request.kind, 'change');

  const decided = await controller.decide(approval.approvalId, { allowed: true });
  assert.equal(decided.ok, true);
  await waitFor(events, 'task-end');

  // The change question also reached the window as exactly one approval
  // event, with the approvalId decide took.
  const asked = events.filter((e) => e.type === 'approval');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].approvalId, approval.approvalId);
  assert.equal(asked[0].kind, 'change');

  // The answer holds the task (title, status, messages) and its changes, so
  // the window can show the conversation and the changes panel.
  const opened = await controller.openTask(task.taskId);
  assert.equal(opened.ok, true);
  assert.equal(opened.task.title, 'Fix the constant');
  assert.equal(opened.task.status, 'done');
  assert.ok(Array.isArray(opened.task.data.messages));
  assert.ok(Array.isArray(opened.changes));
  assert.equal(opened.changes.length, 1);
  assert.equal(opened.changes[0].taskId, task.taskId);
  assert.match(opened.changes[0].path, /app\.js$/);
  assert.equal(opened.changes[0].kind, 'edit');
  assert.equal(opened.changes[0].status, 'applied');
  assert.ok(opened.changes[0].diff);

  // A task without changes answers with an empty list.
  const other = await controller.createTask(folder.id, 'Nothing to change');
  assert.equal(other.ok, true);
  await waitForCount(events, 'task-end', 2);
  const plain = await controller.openTask(other.taskId);
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.changes, []);

  // An unknown task still fails the same way.
  const bad = await controller.openTask('no-task');
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /task/i);
});

test('onEvent returns a function that unsubscribes', async () => {
  const { controller, holder } = await makeController();
  const first = [];
  const second = [];
  const unsub = controller.onEvent((event) => first.push(event));
  controller.onEvent((event) => second.push(event));

  holder.path = await tmpDir('agent8-unsub-');
  await controller.pickFolder();
  const added = await controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(added.ok, true);

  assert.equal(first.length, 1);
  assert.equal(second.length, 1);

  unsub();
  const again = await controller.addFolder({ access: 'edit', autoRun: true });
  // The pick was used up, so this fails without emitting; pick again.
  assert.equal(again.ok, false);
  holder.path = await tmpDir('agent8-unsub2-');
  await controller.pickFolder();
  await controller.addFolder({ access: 'edit', autoRun: true });
  assert.equal(first.length, 1);
  assert.equal(second.length, 2);
});

test('getState marks a folder that vanished from disk', async () => {
  const projectDir = await tmpDir('agent8-gone-');
  const { controller, holder } = await makeController();
  const folder = await addFolderWithPick(controller, projectDir, { access: 'edit', autoRun: false }, holder);

  const before = await controller.getState();
  assert.equal(before.folders.find((f) => f.id === folder.id).missing, false);

  await fs.rm(projectDir, { recursive: true, force: true });
  const after = await controller.getState();
  assert.equal(after.folders.find((f) => f.id === folder.id).missing, true);
});

test('a task that ends in error with the model offline is marked connection lost', async () => {
  const dirA = await tmpDir('agent8-lost-');
  const { controller, holder } = await makeController({
    fetch: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  const events = collectEvents(controller);
  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const created = await controller.createTask(folder.id, 'Do the work');
  assert.equal(created.ok, true);

  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.taskId, created.taskId);
  assert.equal(ended.reason, 'error');
  assert.equal(ended.connectionLost, true);
});

test('a thinking depth chosen while a task runs survives the run and a restart', async () => {
  // The run saves the task after every step. A depth picked mid-run must not
  // be overwritten by the run's own saves, and the requests after the change
  // carry the new depth.
  const dirA = await tmpDir('agent8-effort-');
  const bodies = [];
  const inner = fakeFetch([
    toolCallReply('run_command', '{"command": "git status"}'),
    textReply('Done.'),
  ]);
  const { controller, holder } = await makeController({
    fetch: async (url, options) => {
      if (String(url).endsWith('/v1/chat/completions')) bodies.push(JSON.parse(options.body));
      return inner(url, options);
    },
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: false }, holder);
  const task = await controller.createTask(folder.id, 'Check the repo');
  // The run waits for the person here, so the change lands mid-run.
  const approval = await waitForApproval(events);

  const set = await controller.setEffort(task.taskId, 'high');
  assert.equal(set.ok, true);

  const decided = await controller.decide(approval.approvalId, { allowed: false });
  assert.equal(decided.ok, true);
  const ended = await waitFor(events, 'task-end');
  assert.equal(ended.reason, 'done');

  // The request after the change carries the new depth; the first still
  // carries the default.
  assert.equal(bodies[0].chat_template_kwargs.reasoning_effort, 'xhigh');
  assert.equal(bodies[1].chat_template_kwargs.reasoning_effort, 'high');

  // After the run — and a restart, which is just loading the task again — the
  // task shows the depth the person chose, not the one the run started with.
  const opened = await controller.openTask(task.taskId);
  assert.equal(opened.ok, true);
  assert.equal(opened.task.data.effort, 'high');
});

test('a depth chosen while the run is still being set up is not lost', async () => {
  // The run's setup waits for the memory limit from /props. A choice that
  // lands in that window is on the entry before the run computes its own
  // depth from the task data it loaded earlier, and it must win.
  const dirA = await tmpDir('agent8-effort2-');
  const bodies = [];
  const inner = fakeFetch([textReply('Done.')]);
  const { controller, holder } = await makeController({
    fetch: async (url, options) => {
      if (String(url).endsWith('/props')) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return { status: 200, json: async () => ({ default_generation_settings: { n_ctx: 16384 } }) };
      }
      if (String(url).endsWith('/v1/chat/completions')) bodies.push(JSON.parse(options.body));
      return inner(url, options);
    },
  });
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: true }, holder);
  const task = await controller.createTask(folder.id, 'Do the work');
  await waitFor(events, 'task-end');

  // Send and choose the depth at the same moment: the choice arrives while
  // the run is still being set up.
  const [sent, set] = await Promise.all([
    controller.send(task.taskId, 'Again'),
    controller.setEffort(task.taskId, 'high'),
  ]);
  assert.equal(sent.ok, true);
  assert.equal(set.ok, true);
  await waitForCount(events, 'task-end', 2);

  // The request of the second run carries the chosen depth, and the saved
  // task keeps it.
  assert.equal(bodies[bodies.length - 1].chat_template_kwargs.reasoning_effort, 'high');
  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.data.effort, 'high');
});

test('setEffort refuses a bad depth or an unknown task and saves when idle', async () => {
  const dirA = await tmpDir('agent8-effort3-');
  const { controller, holder } = await makeController();
  const events = collectEvents(controller);

  const folder = await addFolderWithPick(controller, dirA, { access: 'edit', autoRun: true }, holder);
  const task = await controller.createTask(folder.id, 'Do the work');
  await waitFor(events, 'task-end');

  const bad = await controller.setEffort(task.taskId, 'medium');
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /low.*high.*xhigh/i);

  const unknown = await controller.setEffort('no-task', 'high');
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /task/i);

  // The task is not running: the choice is simply saved with it.
  const set = await controller.setEffort(task.taskId, 'low');
  assert.equal(set.ok, true);
  const saved = await controller.openTask(task.taskId);
  assert.equal(saved.task.data.effort, 'low');
});