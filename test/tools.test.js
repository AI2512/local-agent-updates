// Tests for tools.js: createToolRunner connects each tool call to the modules.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createToolRunner } from '../src/core/tools.js';
import { openChanges } from '../src/core/changes.js';

const win = path.win32;

async function makeProject() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tools-'));
  const root = path.join(tmp, 'project');
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'app.js'), 'const x = 1;\nconst y = 2;\n', 'utf8');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { test: 'node --test' } }), 'utf8');
  await fs.writeFile(path.join(root, 'notes.txt'), 'hello world\n', 'utf8');
  return { tmp, root };
}

function makeRunner(result = {}) {
  const specs = [];
  return {
    specs,
    run: async (spec) => {
      specs.push(spec);
      if (spec.onOutput) spec.onOutput('some output\n');
      return {
        ok: result.ok === undefined ? true : result.ok,
        exitCode: result.exitCode === undefined ? 0 : result.exitCode,
        text: result.text === undefined ? 'all tests passed\n' : result.text,
        timedOut: result.timedOut === false ? false : !!result.timedOut,
        stopped: !!result.stopped,
      };
    },
  };
}

// askPerson that the test answers through decide(allowed, note).
function makeAsker() {
  const requests = [];
  let resolveFn = null;
  const askPerson = (request) => {
    requests.push(request);
    return new Promise((resolve) => { resolveFn = resolve; });
  };
  return {
    requests,
    decide(allowed, note) {
      assert.ok(resolveFn, 'askPerson was called');
      const fn = resolveFn;
      resolveFn = null;
      fn({ allowed, note });
    },
    askPerson,
  };
}

async function setup(overrides = {}) {
  const { tmp, root } = await makeProject();
  const changes = await openChanges({ dataDir: path.join(tmp, 'data') });
  const runner = makeRunner(overrides.runnerResult);
  const asker = makeAsker();
  const events = [];
  const folder = { id: 'f1', path: root, name: 'project', access: overrides.access || 'edit', autoRun: true };
  const classify = overrides.classify || (async () => ({ mode: 'refuse', reason: 'Unknown command.' }));
  const checkSyntax = overrides.checkSyntax || (async () => ({ mode: 'refuse', reason: 'No.' }));
  const runTool = createToolRunner({
    folder,
    taskId: 'task-1',
    changes,
    runner,
    classify,
    checkSyntax,
    baseEnv: { SystemRoot: 'C:\\Windows' },
    askPerson: overrides.askPerson || asker.askPerson,
    isAcceptAll: overrides.isAcceptAll || (() => false),
    onEvent: (event) => events.push(event),
  });
  return { tmp, root, changes, runner, asker, events, runTool };
}

const call = (name, args) => ({ callId: 'c1', name, args: JSON.stringify(args) });

// The change tools do real file work before they ask, so the test waits.
// fs promises finish on the thread pool, so a macrotask is needed, not setImmediate.
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error('timed out waiting for askPerson');
}

// ---------------------------------------------------------------- reading tools

test('list_files returns the tree', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('list_files', {}));
  assert.equal(result.failed, false);
  assert.match(result.text, /app\.js/);
  assert.match(result.text, /package\.json/);
});

test('search_text with a match is a normal result', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('search_text', { query: 'hello' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /notes\.txt:1: hello world/);
});

test('search_text with no match is an answer, not a failure', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('search_text', { query: 'zzz not there' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /No lines matched/);
});

test('read_file returns numbered lines', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('read_file', { path: 'src/app.js' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /app\.js \(2 lines\)/);
  assert.match(result.text, /1 {2}const x = 1;/);
});

test('read_file with a missing path fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('read_file', {}));
  assert.equal(result.failed, true);
  assert.match(result.text, /path argument is missing/);
});

// ---------------------------------------------------------------- changes

test('edit_file proposes, the person accepts and the file changes', async () => {
  const { runTool, root, asker, events } = await setup();
  const pending = runTool(call('edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' }));
  await waitFor(() => asker.requests.length === 1);
  assert.equal(asker.requests.length, 1);
  assert.equal(asker.requests[0].kind, 'change');
  assert.equal(asker.requests[0].change.kind, 'edit');
  asker.decide(true);
  const result = await pending;
  assert.equal(result.failed, false);
  assert.match(result.text, /was saved/);
  const content = await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8');
  assert.equal(content, 'const x = 1;\nconst y = 22;\n');
  assert.ok(events.some((e) => e.type === 'approval'));
  assert.ok(events.some((e) => e.type === 'approval-done' && e.allowed === true));
});

test('edit_file rejected with a note is a normal result and the note reaches the model', async () => {
  const { runTool, root, asker } = await setup();
  const pending = runTool(call('edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' }));
  await waitFor(() => asker.requests.length === 1);
  asker.decide(false, 'I like it as it was.');
  const result = await pending;
  assert.equal(result.failed, false);
  assert.match(result.text, /rejected/);
  assert.match(result.text, /I like it as it was\./);
  const content = await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8');
  assert.equal(content, 'const x = 1;\nconst y = 2;\n');
});

test('edit_file with old_text that occurs twice fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('edit_file', { path: 'src/app.js', old_text: 'const', new_text: 'let' }));
  assert.equal(result.failed, true);
  assert.match(result.text, /2 times|twice|exactly once/i);
});

test('write_file proposes a new file', async () => {
  const { runTool, root, asker } = await setup();
  const pending = runTool(call('write_file', { path: 'src/new.js', content: 'export const z = 3;\n' }));
  await waitFor(() => asker.requests.length === 1);
  asker.decide(true);
  const result = await pending;
  assert.equal(result.failed, false);
  assert.equal(await fs.readFile(path.join(root, 'src', 'new.js'), 'utf8'), 'export const z = 3;\n');
});

test('delete_file proposes a deletion', async () => {
  const { runTool, root, asker } = await setup();
  const pending = runTool(call('delete_file', { path: 'notes.txt' }));
  await waitFor(() => asker.requests.length === 1);
  asker.decide(true);
  const result = await pending;
  assert.equal(result.failed, false);
  await assert.rejects(fs.readFile(path.join(root, 'notes.txt'), 'utf8'));
});

test('accept all saves edits without asking', async () => {
  const { runTool, root, asker, events } = await setup({ isAcceptAll: () => true });
  const result = await runTool(call('edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /accept all/);
  assert.equal(asker.requests.length, 0);
  assert.equal(await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8'), 'const x = 1;\nconst y = 22;\n');
});

test('accept all still asks for a deletion', async () => {
  const { runTool, root, asker } = await setup({ isAcceptAll: () => true });
  const pending = runTool(call('delete_file', { path: 'notes.txt' }));
  await waitFor(() => asker.requests.length === 1);
  assert.equal(asker.requests.length, 1);
  asker.decide(true);
  const result = await pending;
  assert.equal(result.failed, false);
  await assert.rejects(fs.readFile(path.join(root, 'notes.txt'), 'utf8'));
});

test('a read folder refuses the change tools', async () => {
  const { runTool } = await setup({ access: 'read' });
  const result = await runTool(call('edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' }));
  assert.equal(result.failed, true);
  assert.match(result.text, /read access/);
});

// ---------------------------------------------------------------- commands

test('an auto command runs through the runner without asking', async () => {
  const spec = { mode: 'auto', exe: 'C:\\node\\node.exe', args: ['--test'], env: { A: '1' }, cwd: 'ROOT' };
  const { runTool, asker, runner } = await setup({ classify: async () => spec });
  const result = await runTool(call('run_command', { command: 'node --test' }));
  assert.equal(result.failed, false);
  assert.equal(asker.requests.length, 0);
  assert.equal(runner.specs.length, 1);
  assert.equal(runner.specs[0].exe, 'C:\\node\\node.exe');
  assert.match(result.text, /exit code 0/);
  assert.match(result.text, /all tests passed/);
});

test('a non-zero exit code is a normal result', async () => {
  const spec = { mode: 'auto', exe: 'node.exe', args: ['--test'], env: {}, cwd: 'ROOT' };
  const { runTool } = await setup({
    classify: async () => spec,
    runnerResult: { ok: false, exitCode: 1, text: '1 test failed\n' },
  });
  const result = await runTool(call('run_command', { command: 'node --test' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /exit code 1/);
  assert.match(result.text, /1 test failed/);
});

test('an ask command runs through cmd.exe when approved', async () => {
  const { runTool, asker, runner, root } = await setup({
    classify: async () => ({ mode: 'ask', why: 'It can reach files outside your folder.' }),
  });
  const pending = runTool(call('run_command', { command: 'npm install' }));
  await waitFor(() => asker.requests.length === 1);
  assert.equal(asker.requests.length, 1);
  assert.equal(asker.requests[0].kind, 'command');
  assert.equal(asker.requests[0].command, 'npm install');
  // The card shows the folder next to the command, so the request carries it.
  assert.equal(asker.requests[0].folder, root);
  asker.decide(true);
  const result = await pending;
  assert.equal(result.failed, false);
  assert.equal(runner.specs.length, 1);
  assert.equal(runner.specs[0].verbatim, true);
  assert.match(runner.specs[0].exe, /cmd\.exe$/i);
  assert.deepEqual(runner.specs[0].args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(runner.specs[0].cwd, root);
});

test('an ask command the person refuses is a failure', async () => {
  const { runTool, asker } = await setup({ classify: async () => ({ mode: 'ask', why: 'x' }) });
  const pending = runTool(call('run_command', { command: 'npm install' }));
  await waitFor(() => asker.requests.length === 1);
  asker.decide(false);
  const result = await pending;
  assert.equal(result.failed, true);
  assert.match(result.text, /chose not to run/);
});

test('a refused command is a failure', async () => {
  const { runTool } = await setup({ classify: async () => ({ mode: 'refuse', reason: 'Commands with && are refused.' }) });
  const result = await runTool(call('run_command', { command: 'a && b' }));
  assert.equal(result.failed, true);
  assert.match(result.text, /&&/);
});

test('a missing command argument fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('run_command', {}));
  assert.equal(result.failed, true);
  assert.match(result.text, /command argument is missing/);
});

test('runner output reaches the interface as tool-output events', async () => {
  const spec = { mode: 'auto', exe: 'node.exe', args: [], env: {}, cwd: 'ROOT' };
  const { runTool, events } = await setup({ classify: async () => spec });
  await runTool({ callId: 'c9', name: 'run_command', args: JSON.stringify({ command: 'node --test' }) });
  const outputs = events.filter((e) => e.type === 'tool-output');
  assert.ok(outputs.length >= 1);
  assert.equal(outputs[0].callId, 'c9');
  assert.equal(outputs[0].text, 'some output\n');
});

// ---------------------------------------------------------------- check_syntax

test('check_syntax on valid JSON does not run a process', async () => {
  const { runTool, runner } = await setup();
  const result = await runTool(call('check_syntax', { path: 'package.json' }));
  assert.equal(result.failed, false);
  assert.match(result.text, /valid JSON/);
  assert.equal(runner.specs.length, 0);
});

test('check_syntax on broken JSON fails', async () => {
  const { tmp, root, runTool } = await setup();
  await fs.writeFile(path.join(root, 'bad.json'), '{ oops', 'utf8');
  const result = await runTool(call('check_syntax', { path: 'bad.json' }));
  assert.equal(result.failed, true);
  assert.match(result.text, /not valid JSON/);
});

test('check_syntax on a .js file runs the locked check', async () => {
  const verdict = { mode: 'auto', exe: 'node.exe', args: ['--check'], env: {}, cwd: 'ROOT' };
  const { runTool, runner } = await setup({ checkSyntax: async (p) => { assert.equal(p, 'src/app.js'); return verdict; } });
  const result = await runTool(call('check_syntax', { path: 'src/app.js' }));
  assert.equal(result.failed, false);
  assert.equal(runner.specs.length, 1);
});

test('check_syntax on a .txt file fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('check_syntax', { path: 'notes.txt' }));
  assert.equal(result.failed, true);
  assert.match(result.text, /\.js, \.mjs, \.cjs and \.json/);
});

// ---------------------------------------------------------------- plan and errors

test('update_plan emits a plan event and lists the steps', async () => {
  const { runTool, events } = await setup();
  const result = await runTool(call('update_plan', { steps: [{ text: 'Read', status: 'done' }, { text: 'Edit', status: 'active' }] }));
  assert.equal(result.failed, false);
  assert.match(result.text, /1\. \[done\] Read/);
  const plan = events.find((e) => e.type === 'plan');
  assert.equal(plan.steps.length, 2);
});

test('update_plan with a bad status fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('update_plan', { steps: [{ text: 'Read', status: 'maybe' }] }));
  assert.equal(result.failed, true);
  assert.match(result.text, /pending.*active.*done/);
});

test('update_plan without steps fails', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('update_plan', {}));
  assert.equal(result.failed, true);
});

test('an unknown tool fails without crashing', async () => {
  const { runTool } = await setup();
  const result = await runTool(call('teleport', {}));
  assert.equal(result.failed, true);
  assert.match(result.text, /no tool called "teleport"/);
});

test('arguments that are not valid JSON fail', async () => {
  const { runTool } = await setup();
  const result = await runTool({ callId: 'c1', name: 'read_file', args: '{"path": ' });
  assert.equal(result.failed, true);
  assert.match(result.text, /not valid JSON/);
});

test('arguments that are a list fail', async () => {
  const { runTool } = await setup();
  const result = await runTool({ callId: 'c1', name: 'read_file', args: '["src/app.js"]' });
  assert.equal(result.failed, true);
  assert.match(result.text, /not a JSON object/);
});

test('every tool call emits tool-start and tool-end with the taskId', async () => {
  const { runTool, events } = await setup();
  await runTool(call('list_files', {}));
  const start = events.find((e) => e.type === 'tool-start');
  const end = events.find((e) => e.type === 'tool-end');
  assert.equal(start.taskId, 'task-1');
  assert.equal(start.callId, 'c1');
  assert.equal(start.name, 'list_files');
  assert.equal(end.taskId, 'task-1');
  assert.equal(end.callId, 'c1');
  assert.equal(end.failed, false);
});

// ---------------------------------------------------------------- approval event

test('the approval event carries the approvalId that askPerson returned', async () => {
  const { tmp, root } = await makeProject();
  const events = [];
  const changes = await openChanges({ dataDir: path.join(tmp, 'data') });
  let resolveFn = null;
  const askPerson = (request) => {
    assert.equal(request.kind, 'command');
    const pending = new Promise((resolve) => { resolveFn = resolve; });
    pending.approvalId = 'ap-77';
    return pending;
  };
  const folder = { id: 'f1', path: root, name: 'project', access: 'edit', autoRun: true };
  const runTool = createToolRunner({
    folder,
    taskId: 'task-1',
    changes,
    runner: makeRunner(),
    classify: async () => ({ mode: 'ask', why: 'It can reach files outside your folder.' }),
    checkSyntax: async () => ({ mode: 'refuse', reason: 'No.' }),
    baseEnv: { SystemRoot: 'C:\\Windows' },
    askPerson,
    isAcceptAll: () => false,
    onEvent: (event) => events.push(event),
  });

  const pending = runTool(call('run_command', { command: 'npm install' }));
  await waitFor(() => events.some((e) => e.type === 'approval'));

  // Exactly one approval event, and it carries the id decide takes.
  const approvals = events.filter((e) => e.type === 'approval');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].approvalId, 'ap-77');
  assert.equal(approvals[0].taskId, 'task-1');
  assert.equal(approvals[0].callId, 'c1');
  assert.equal(approvals[0].kind, 'command');
  assert.equal(approvals[0].command, 'npm install');
  assert.equal(approvals[0].request.command, 'npm install');

  resolveFn({ allowed: false });
  const result = await pending;
  assert.equal(result.failed, true);
});

// ---------------------------------------------------------------- stop

test('a stop while waiting for approval resolves as not allowed', async () => {
  const { runTool, asker, events } = await setup({ classify: async () => ({ mode: 'ask', why: 'x' }) });
  const controller = new AbortController();
  const pending = runTool({ callId: 'c1', name: 'run_command', args: JSON.stringify({ command: 'npm install' }), signal: controller.signal });
  await waitFor(() => asker.requests.length === 1);
  controller.abort();
  const result = await pending;
  assert.equal(result.failed, false);
  assert.equal(result.text, 'Stopped by the person.');
  assert.ok(events.some((e) => e.type === 'approval-done' && e.allowed === false));
});

test('a stop while a change waits for approval resolves as stopped', async () => {
  const { runTool, asker } = await setup();
  const controller = new AbortController();
  const pending = runTool({ callId: 'c1', name: 'edit_file', args: JSON.stringify({ path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' }), signal: controller.signal });
  await waitFor(() => asker.requests.length === 1);
  controller.abort();
  const result = await pending;
  assert.equal(result.failed, false);
  assert.equal(result.text, 'Stopped by the person.');
});

test('a stopped process is a normal result', async () => {
  const spec = { mode: 'auto', exe: 'node.exe', args: [], env: {}, cwd: 'ROOT' };
  const { runTool } = await setup({ classify: async () => spec, runnerResult: { stopped: true, text: '' } });
  const result = await runTool(call('run_command', { command: 'node --test' }));
  assert.equal(result.failed, false);
  assert.equal(result.text, 'Stopped by the person.');
});