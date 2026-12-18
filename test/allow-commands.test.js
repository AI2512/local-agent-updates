// allow-commands.test.js — "Allow all commands in this task".
//
// The person answers one command card with "Allow all commands in this task".
// From then on, commands of that task that would ask run at once; refused
// commands stay refused, other tasks still ask, and Stop ends it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createApprovalCenter } from '../src/main/approvals.js';
import { createToolRunner } from '../src/core/tools.js';
import { createConversation } from '../src/ui/conversation.js';
import { createConversationView } from '../src/ui/conversation-view.js';

installDom();

const commandRequest = { kind: 'command', command: 'npm install', folder: 'D:\\p', why: 'Not on the safe list.' };

function center() {
  const events = [];
  const changes = { acceptAll: async () => ({ ok: true }) };
  return { events, approvals: createApprovalCenter({ changes, emit: (e) => events.push(e) }) };
}

test('allowing all commands on a command card remembers the task', async () => {
  const { approvals } = center();
  const pending = approvals.askPerson('t1', commandRequest);
  const result = await approvals.decide(pending.approvalId, { allowed: true, allowAllCommands: true });
  assert.equal(result.ok, true);
  assert.deepEqual(await pending, { allowed: true, note: '' });
  assert.equal(approvals.allowsCommands('t1'), true);
  assert.equal(approvals.allowsCommands('t2'), false, 'another task still asks');
  assert.deepEqual(approvals.commandTasks(), ['t1']);
});

test('a refusal or a change card never allows all commands', async () => {
  const { approvals } = center();
  const refused = approvals.askPerson('t1', commandRequest);
  await approvals.decide(refused.approvalId, { allowed: false, allowAllCommands: true });
  const change = approvals.askPerson('t2', { kind: 'change', change: { path: 'a.js' } });
  await approvals.decide(change.approvalId, { allowed: true, allowAllCommands: true });
  assert.equal(approvals.allowsCommands('t1'), false);
  assert.equal(approvals.allowsCommands('t2'), false);
});

test('forgetCommands ends it and tells the window to refresh', async () => {
  const { approvals, events } = center();
  const pending = approvals.askPerson('t1', commandRequest);
  await approvals.decide(pending.approvalId, { allowed: true, allowAllCommands: true });
  approvals.forgetCommands('t1');
  assert.equal(approvals.allowsCommands('t1'), false);
  assert.ok(events.some((e) => e.type === 'state'));
  // The end of a run clears the waiting cards, not the choice.
  const again = approvals.askPerson('t2', commandRequest);
  await approvals.decide(again.approvalId, { allowed: true, allowAllCommands: true });
  approvals.cancelTask('t2');
  assert.equal(approvals.allowsCommands('t2'), true);
});

function runnerWith(verdict, allowed) {
  const specs = [];
  const asked = [];
  const runTool = createToolRunner({
    folder: { id: 'f1', path: 'D:\\p', name: 'p', access: 'edit', autoRun: true },
    taskId: 't1',
    changes: {},
    runner: { run: async (spec) => { specs.push(spec); return { ok: true, exitCode: 0, text: 'done\n', timedOut: false, stopped: false }; } },
    classify: async () => verdict,
    checkSyntax: async () => ({ mode: 'refuse', reason: 'No.' }),
    baseEnv: { SystemRoot: 'C:\\Windows' },
    askPerson: (request) => { asked.push(request); return new Promise(() => {}); },
    isAcceptAll: () => false,
    allowsCommands: () => allowed,
    onEvent: () => {},
  });
  const run = (command) => runTool({ callId: 'c1', name: 'run_command', args: JSON.stringify({ command }) });
  return { run, specs, asked };
}

test('with all commands allowed, a command that would ask runs at once through cmd.exe', async () => {
  const { run, specs, asked } = runnerWith({ mode: 'ask', why: 'x' }, true);
  const result = await run('npm install');
  assert.equal(result.failed, false);
  assert.equal(asked.length, 0, 'the person was asked');
  assert.equal(specs.length, 1);
  assert.match(specs[0].exe, /cmd\.exe$/i);
  assert.equal(specs[0].cwd, 'D:\\p');
});

test('with all commands allowed, a refused command stays refused', async () => {
  const { run, specs } = runnerWith({ mode: 'refuse', reason: 'The folder has read access.' }, true);
  const result = await run('npm install');
  assert.equal(result.failed, true);
  assert.equal(specs.length, 0);
});

test('without it, the command still asks', async () => {
  const { run, specs, asked } = runnerWith({ mode: 'ask', why: 'x' }, false);
  run('npm install');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked.length, 1);
  assert.equal(specs.length, 0);
});

test('the command card button sends allowAllCommands', () => {
  const store = createConversation();
  store.apply({ type: 'task-start', taskId: 't1' });
  store.apply({ type: 'approval', taskId: 't1', approvalId: 'a1', callId: 'c1', request: commandRequest });
  const decisions = [];
  const container = new FakeElement('div');
  createConversationView(container, { onDecide: (id, d) => decisions.push([id, d]) }).render(store.snapshot(), 5000);
  const button = findAll(container, 'btn').find((b) => b.textContent === 'Allow all commands in this task');
  assert.ok(button, 'the button is missing');
  button.click();
  assert.deepEqual(decisions, [['a1', { allowed: true, allowAllCommands: true }]]);
});
