// Tests for agent.js: the loop with a fake model that plays back scripted replies.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgent } from '../src/core/agent.js';
import { createToolRunner } from '../src/core/tools.js';
import { openChanges } from '../src/core/changes.js';

// ---------------------------------------------------------------- fakes

function tc(id, name, args) {
  return { id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } };
}

function reply(message, extra = {}) {
  return { ok: true, message: { role: 'assistant', ...message }, usage: { prompt_tokens: 10, completion_tokens: 5 }, finishReason: 'stop', ...extra };
}

function fakeModel(replies) {
  const calls = [];
  let index = 0;
  return {
    calls,
    chat: async ({ messages, tools, signal, onThinking, onText }) => {
      calls.push({ messages, tools });
      const entry = replies[Math.min(index, replies.length - 1)];
      index++;
      if (typeof entry === 'function') return entry({ onThinking, onText, signal, index: index - 1 });
      return entry;
    },
  };
}

function fakeContext() {
  const usages = [];
  return {
    usages,
    fit: async (messages) => ({ messages: messages.slice(), used: 100, shortened: false }),
    recordUsage: (sent, usage) => usages.push({ sent, usage }),
  };
}

function fakeRunTool(script) {
  const calls = [];
  let index = 0;
  const runTool = async (request) => {
    calls.push(request);
    const entry = script[Math.min(index, script.length - 1)];
    index++;
    if (typeof entry === 'function') return entry(request);
    return entry === undefined ? { text: 'ok', failed: false } : entry;
  };
  return { runTool, calls };
}

function setup({ replies, runTool, context, onEvent }) {
  const model = fakeModel(replies);
  const ctx = context || fakeContext();
  const agent = createAgent({
    taskId: 'task-1',
    model,
    runTool: runTool || fakeRunTool([]).runTool,
    systemPrompt: 'SYS',
    tools: [{ type: 'function', function: { name: 'read_file' } }],
    context: ctx,
    onEvent,
  });
  return { agent, model, ctx };
}

// ------------------------------------------------- real tool runner setup

async function makeProject() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-'));
  const root = path.join(tmp, 'project');
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'app.js'), 'const x = 1;\nconst y = 2;\n', 'utf8');
  await fs.writeFile(path.join(root, 'notes.txt'), 'hello world\n', 'utf8');
  return { tmp, root };
}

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

async function realSetup(overrides = {}) {
  const { tmp, root } = await makeProject();
  const changes = await openChanges({ dataDir: path.join(tmp, 'data') });
  const asker = makeAsker();
  const events = [];
  const folder = { id: 'f1', path: root, name: 'project', access: 'edit', autoRun: true };
  const runTool = createToolRunner({
    folder,
    taskId: 'task-1',
    changes,
    runner: {
      run: async (spec) => {
        if (spec.onOutput) spec.onOutput('all tests passed\n');
        return { ok: true, exitCode: 0, text: 'all tests passed\n', timedOut: false, stopped: false };
      },
    },
    classify: overrides.classify || (async () => ({ mode: 'refuse', reason: 'Unknown command.' })),
    checkSyntax: async () => ({ mode: 'refuse', reason: 'No.' }),
    baseEnv: { SystemRoot: 'C:\\Windows' },
    askPerson: asker.askPerson,
    isAcceptAll: overrides.isAcceptAll || (() => false),
    onEvent: (event) => events.push(event),
  });
  return { tmp, root, changes, asker, events, runTool };
}

async function waitFor(fn) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error('timed out waiting');
}

// ---------------------------------------------------------------- the loop

test('a full task: search, read, edit, test, answer', async () => {
  const events = [];
  const { runTool, calls: toolCalls } = fakeRunTool([
    { text: 'src/app.js:2: const y = 2;', failed: false },
    { text: 'src/app.js (2 lines)\n1  const x = 1;\n2  const y = 2;', failed: false },
    { text: 'The change to src/app.js was saved.', failed: false },
    { text: 'The command finished with exit code 0.\nall tests passed', failed: false },
  ]);
  const { agent, model, ctx } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'search_text', { query: 'const y' })] }),
      reply({ content: '', tool_calls: [tc('c2', 'read_file', { path: 'src/app.js' })] }),
      reply({ content: '', tool_calls: [tc('c3', 'edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' })] }),
      reply({ content: '', tool_calls: [tc('c4', 'run_command', { command: 'node --test' })] }),
      ({ onText }) => {
        onText('Done.');
        return reply({ content: 'Done.' });
      },
    ],
    runTool,
    onEvent: (e) => events.push(e),
  });

  const result = await agent.send([], 'Fix the constant.');

  assert.equal(result.reason, 'done');
  assert.equal(result.detail, 'Done.');
  assert.equal(toolCalls.length, 4);
  assert.deepEqual(toolCalls.map((c) => c.name), ['search_text', 'read_file', 'edit_file', 'run_command']);

  // The history keeps the whole conversation, without the system prompt.
  const roles = result.messages.map((m) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
  assert.equal(result.messages[0].content, 'Fix the constant.');
  assert.equal(result.messages[2].tool_call_id, 'c1');
  assert.equal(result.messages[9].content, 'Done.');

  // The system prompt leads every request; the tools go along.
  assert.equal(model.calls.length, 5);
  assert.equal(model.calls[0].messages[0].role, 'system');
  assert.equal(model.calls[0].messages[0].content, 'SYS');
  assert.equal(model.calls[0].tools.length, 1);

  // Usage is recorded after every reply.
  assert.equal(ctx.usages.length, 5);
  assert.deepEqual(ctx.usages[0].usage, { prompt_tokens: 10, completion_tokens: 5 });

  // Events carry the task id; the tool events come from the tool runner.
  assert.ok(events.every((e) => e.taskId === 'task-1'));
  assert.ok(events.some((e) => e.type === 'turn-end'));
  assert.ok(events.some((e) => e.type === 'context' && e.used === 100));
  assert.ok(events.some((e) => e.type === 'text' && e.text === 'Done.'));
});

test('send does not change the messages it was given', async () => {
  const { agent } = setup({ replies: [reply({ content: 'Done.' })] });
  const input = [{ role: 'user', content: 'hello' }];
  const result = await agent.send(input, 'go');
  assert.equal(input.length, 1);
  assert.equal(result.messages.length, 3);
});

test('resume continues after a limit and the step count starts again', async () => {
  const many = [
    ...Array.from({ length: 60 }, () => reply({ content: '', tool_calls: [tc('c', 'update_plan', { steps: [] })] })),
    reply({ content: 'Done.' }),
  ];
  const { agent, model } = setup({ replies: many, runTool: fakeRunTool([]).runTool });
  const limited = await agent.send([], 'go');
  assert.equal(limited.reason, 'limit');
  assert.equal(model.calls.length, 60);

  const done = await agent.resume(limited.messages);
  assert.equal(done.reason, 'done');
  assert.equal(model.calls.length, 61);
});

// ---------------------------------------------------------------- accidents

test('an empty reply is nudged with the tail of the thinking, not saved', async () => {
  const thinking = 'x'.repeat(5000);
  const { agent, model } = setup({
    replies: [
      reply({ content: '', reasoning_content: thinking }),
      reply({ content: 'Done.' }),
    ],
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');

  // The nudge went to the model only.
  const sent = model.calls[1].messages;
  const nudge = sent[sent.length - 1];
  assert.equal(nudge.role, 'user');
  assert.match(nudge.content, /stopped inside your thinking/);
  assert.ok(nudge.content.endsWith(thinking.slice(-4000)));
  assert.ok(nudge.content.length < 4300);
  // The history holds only the two real messages.
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[2].content, 'Done.');
});

test('three empty replies in a row end with an error', async () => {
  const empty = () => reply({ content: '', reasoning_content: 'hmm' });
  const { agent, model } = setup({ replies: [empty(), empty(), empty(), empty()] });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'error');
  assert.match(result.detail, /3 times in a row/);
  assert.equal(model.calls.length, 4);
});

test('a reply with text after an empty one resets the count', async () => {
  const empty = () => reply({ content: '', reasoning_content: 'hmm' });
  const { agent } = setup({
    replies: [empty(), reply({ content: '', tool_calls: [tc('c', 'update_plan', { steps: [] })] }), empty(), reply({ content: 'Done.' })],
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
});

// ---------------------------------------------------------------- failures

test('the same failing call warns after 3 and ends after 5', async () => {
  const { runTool, calls: toolCalls } = fakeRunTool([{ text: 'No lines matched', failed: true }]);
  const same = () => reply({ content: '', tool_calls: [tc('c', 'search_text', { query: 'zzz' })] });
  const { agent, model } = setup({ replies: [same(), same(), same(), same(), same()], runTool });
  const result = await agent.send([], 'go');

  assert.equal(result.reason, 'error');
  assert.match(result.detail, /failed 5 times in a row/);
  assert.equal(model.calls.length, 5);
  assert.equal(toolCalls.length, 5);

  const toolTexts = result.messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.equal(toolTexts.length, 5);
  assert.doesNotMatch(toolTexts[1], /Try something else/);
  assert.match(toolTexts[2], /failed 3 times in a row/);
  assert.match(toolTexts[2], /Try something else/);
  assert.match(toolTexts[4], /failed 5 times in a row/);
});

test('a failure resets when the call changes', async () => {
  const { runTool } = fakeRunTool([
    { text: 'No lines matched', failed: true },
    { text: 'No lines matched', failed: true },
    { text: 'src/app.js:1: hello', failed: false },
  ]);
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'search_text', { query: 'zzz' })] }),
      reply({ content: '', tool_calls: [tc('c2', 'search_text', { query: 'zzz' })] }),
      reply({ content: '', tool_calls: [tc('c3', 'search_text', { query: 'hello' })] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
});

test('a runTool that throws does not crash the loop', async () => {
  const { runTool } = fakeRunTool([
    () => { throw new Error('boom'); },
    { text: 'ok', failed: false },
  ]);
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'read_file', { path: 'a.js' })] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
  const toolMsg = result.messages.find((m) => m.role === 'tool');
  assert.match(toolMsg.content, /failed unexpectedly: boom/);
});

test('a tool call without a name gets an error result', async () => {
  const { runTool, calls: toolCalls } = fakeRunTool([]);
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [{ id: 'c1', type: 'function', function: {} }] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
  assert.equal(toolCalls.length, 0);
  const toolMsg = result.messages.find((m) => m.role === 'tool');
  assert.match(toolMsg.content, /no name/);
});

// ---------------------------------------------------------------- stop

test('stop during thinking returns stopped and keeps the partial text', async () => {
  const { agent, model } = setup({
    replies: [
      ({ onThinking }) => {
        onThinking('Let me think');
        return {
          ok: false,
          reason: 'The connection ended before the reply was complete.',
          stopped: true,
          message: { role: 'assistant', content: 'Let me look', tool_calls: [tc('c1', 'read_file', {})] },
        };
      },
    ],
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'stopped');
  assert.match(result.detail, /connection ended/);
  assert.equal(model.calls.length, 1);
  // The partial message stays, but its unfinished tool calls are dropped.
  const partial = result.messages[result.messages.length - 1];
  assert.equal(partial.content, 'Let me look');
  assert.equal(partial.tool_calls, undefined);
});

test('stop during a command gives every tool call a result', async () => {
  const controller = new AbortController();
  const { runTool } = fakeRunTool([
    ({ signal }) => {
      assert.equal(signal, controller.signal);
      controller.abort();
      return { text: 'Stopped by the person.', failed: false };
    },
  ]);
  const { agent } = setup({
    replies: [reply({ content: '', tool_calls: [tc('c1', 'run_command', { command: 'npm test' }), tc('c2', 'run_command', { command: 'node --test' })] })],
    runTool,
  });
  const result = await agent.send([], 'go', { signal: controller.signal });
  assert.equal(result.reason, 'stopped');
  const tools = result.messages.filter((m) => m.role === 'tool');
  assert.equal(tools.length, 2);
  assert.equal(tools[0].content, 'Stopped by the person.');
  assert.equal(tools[1].content, 'Stopped by the person.');
  assert.equal(tools[1].tool_call_id, 'c2');
});

test('stop before the first request returns stopped', async () => {
  const controller = new AbortController();
  controller.abort();
  const { agent, model } = setup({ replies: [reply({ content: 'Done.' })] });
  const result = await agent.send([], 'go', { signal: controller.signal });
  assert.equal(result.reason, 'stopped');
  assert.equal(model.calls.length, 0);
});

test('stop while waiting for approval resolves the ask as not allowed', async () => {
  const { runTool, asker, events, root } = await realSetup({
    classify: async () => ({ mode: 'ask', why: 'It can reach files outside your folder.' }),
  });
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'run_command', { command: 'npm install' })] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const controller = new AbortController();
  const pending = agent.send([], 'go', { signal: controller.signal });
  await waitFor(() => asker.requests.length === 1);
  controller.abort();
  const result = await pending;

  assert.equal(result.reason, 'stopped');
  const toolMsg = result.messages.find((m) => m.role === 'tool');
  assert.equal(toolMsg.content, 'Stopped by the person.');
  assert.ok(events.some((e) => e.type === 'approval-done' && e.allowed === false));
  assert.equal(asker.requests[0].kind, 'command');
  assert.equal(asker.requests[0].command, 'npm install');
  assert.ok(root);
});

// ------------------------------------------------- with the real tool runner

test('a rejected change with a note is a normal result the model sees', async () => {
  const { runTool, root, asker, events } = await realSetup();
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' })] }),
      reply({ content: 'I will keep it as it was.' }),
    ],
    runTool,
  });
  const pending = agent.send([], 'go');
  await waitFor(() => asker.requests.length === 1);
  asker.decide(false, 'I like it as it was.');
  const result = await pending;

  assert.equal(result.reason, 'done');
  const toolMsg = result.messages.find((m) => m.role === 'tool');
  assert.match(toolMsg.content, /rejected/);
  assert.match(toolMsg.content, /I like it as it was\./);
  assert.equal(await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8'), 'const x = 1;\nconst y = 2;\n');
  // The tool events carry the task id and the call id.
  const starts = events.filter((e) => e.type === 'tool-start');
  assert.deepEqual(starts.map((e) => e.callId), ['c1']);
  assert.ok(starts.every((e) => e.taskId === 'task-1'));
  assert.ok(events.some((e) => e.type === 'tool-end' && e.callId === 'c1' && e.failed === false));
});

test('accept all saves edits and a deletion still asks', async () => {
  const { runTool, root, asker } = await realSetup({ isAcceptAll: () => true });
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' })] }),
      reply({ content: '', tool_calls: [tc('c2', 'delete_file', { path: 'notes.txt' })] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const pending = agent.send([], 'go');
  await waitFor(() => asker.requests.length === 1);
  assert.equal(asker.requests[0].kind, 'change');
  asker.decide(true);
  const result = await pending;

  assert.equal(result.reason, 'done');
  assert.equal(await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8'), 'const x = 1;\nconst y = 22;\n');
  await assert.rejects(fs.readFile(path.join(root, 'notes.txt'), 'utf8'));
});

test('bad arguments and unknown tools go back to the model as errors', async () => {
  const { runTool } = await realSetup();
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'read_file', '{"path": ')] }),
      reply({ content: '', tool_calls: [tc('c2', 'frobnicate', { path: 'a.js' })] }),
      reply({ content: '', tool_calls: [tc('c3', 'read_file', {})] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const result = await agent.send([], 'go');
  assert.equal(result.reason, 'done');
  const tools = result.messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(tools[0], /not valid JSON/);
  assert.match(tools[1], /no tool called "frobnicate"/);
  assert.match(tools[2], /path argument is missing/);
});

// ------------------------------------------------- reasoning in the history

test('old thinking is stripped from the sent copy, not the saved history', async () => {
  const { agent, model } = setup({
    replies: [
      reply({ content: '', reasoning_content: 'TURN THOUGHT', tool_calls: [tc('c1', 'read_file', { path: 'a.js' })] }),
      reply({ content: 'Done.', reasoning_content: 'ANSWER THOUGHT' }),
      reply({ content: 'Again.', reasoning_content: 'SECOND TURN' }),
    ],
    runTool: fakeRunTool([]).runTool,
  });

  const first = await agent.send([], 'one');
  assert.equal(first.reason, 'done');

  // Within the first task, the thinking of the current turn was sent.
  const sentFirst = model.calls[1].messages;
  const turnAssistant = sentFirst.find((m) => m.role === 'assistant' && Array.isArray(m.tool_calls));
  assert.equal(turnAssistant.reasoning_content, 'TURN THOUGHT');

  // The saved history keeps everything.
  assert.equal(first.messages[1].reasoning_content, 'TURN THOUGHT');
  assert.equal(first.messages[3].reasoning_content, 'ANSWER THOUGHT');

  // The second task starts with the whole history; the thinking of the turn
  // before the latest user message must not be sent.
  const second = await agent.send(first.messages, 'two');
  assert.equal(second.reason, 'done');
  const sentSecond = model.calls[2].messages;
  assert.deepEqual(sentSecond.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'user']);
  assert.equal(sentSecond[2].reasoning_content, undefined);
  assert.equal(sentSecond[4].reasoning_content, undefined);
  assert.equal(sentSecond[5].content, 'two');

  // The saved history still keeps the thinking.
  assert.equal(second.messages[1].reasoning_content, 'TURN THOUGHT');
  assert.equal(second.messages[3].reasoning_content, 'ANSWER THOUGHT');
});

test('a change stopped while waiting for approval is not saved by a later accept all', async () => {
  const { runTool, root, asker, changes } = await realSetup();
  const { agent } = setup({
    replies: [
      reply({ content: '', tool_calls: [tc('c1', 'edit_file', { path: 'src/app.js', old_text: 'const y = 2;', new_text: 'const y = 22;' })] }),
      reply({ content: 'Done.' }),
    ],
    runTool,
  });
  const controller = new AbortController();
  const pending = agent.send([], 'go', { signal: controller.signal });
  await waitFor(() => asker.requests.length === 1);
  controller.abort();
  const result = await pending;

  assert.equal(result.reason, 'stopped');
  const toolMsg = result.messages.find((m) => m.role === 'tool');
  assert.equal(toolMsg.content, 'Stopped by the person.');

  // The file is unchanged and the change is no longer "proposed".
  assert.equal(await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8'), 'const x = 1;\nconst y = 2;\n');
  const [change] = changes.list('task-1');
  assert.equal(change.status, 'rejected');

  // The person presses "accept all in this task" later: the stopped change
  // stays stopped and the file stays as it was.
  const accepted = await changes.acceptAll('task-1');
  assert.deepEqual(accepted.applied, []);
  assert.equal(await fs.readFile(path.join(root, 'src', 'app.js'), 'utf8'), 'const x = 1;\nconst y = 2;\n');
});