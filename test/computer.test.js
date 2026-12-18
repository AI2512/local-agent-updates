// Computer use with a fake desktop: coordinates, the own-window refusal,
// browser and terminal windows asked once per window, password fields asked
// every time, the locked screen, and the tool list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createComputerExtension } from '../src/main/computer/computer-tools.js';
import { windowKind, computerToolDefinitions, COMPUTER_TOOL_NAMES } from '../src/core/computer-format.js';

function fakeDesktop({ under = { pid: 50, process: 'notepad', title: 'notes', hwnd: 7 }, focus = null, locked = false } = {}) {
  const calls = [];
  const state = { under, focus: focus || { ...under, password: false }, locked };
  return {
    calls,
    state,
    async request(op, args = {}) {
      calls.push({ op, ...args });
      if (op === 'locked') return { ok: true, locked: state.locked };
      if (op === 'screenshot') return { ok: true, image: 'AAAA', width: 1280, height: 800, screenWidth: 2560, screenHeight: 1600 };
      if (op === 'pointInfo') return { ok: true, ...state.under };
      if (op === 'focusInfo') return { ok: true, ...state.focus };
      return { ok: true };
    },
  };
}

function runner(desktop, answers = []) {
  const asked = [];
  const ext = createComputerExtension({ desktop, appPid: 999 });
  const tools = ext.tools({
    task: { id: 't1' },
    askPerson: (request) => {
      asked.push(request);
      const answer = answers.length ? answers.shift() : { allowed: true };
      const p = Promise.resolve(answer);
      p.approvalId = `a${asked.length}`;
      return p;
    },
  });
  const call = (name, args) => tools.get(name)({ callId: 'c', args, signal: null, emit: () => {} });
  return { ext, call, asked };
}

test('a click maps screenshot pixels to screen pixels and returns a fresh screenshot', async () => {
  const d = fakeDesktop();
  const { call } = runner(d);
  const r = await call('computer_click', { x: 100, y: 50 });
  assert.equal(r.failed, false, r.text);
  assert.deepEqual(d.calls.find((c) => c.op === 'click'), { op: 'click', x: 200, y: 100, button: 'left', double: false });
  assert.match(r.images[0], /^data:image\/jpeg;base64,/);
  const out = await call('computer_click', { x: 1300, y: 10 });
  assert.equal(out.failed, true);
  assert.match(out.text, /outside the screenshot/);
});

test("Nekuro's own windows are refused", async () => {
  const d = fakeDesktop({ under: { pid: 999, process: 'electron', title: 'Nekuro', hwnd: 1 } });
  const { call } = runner(d);
  const r = await call('computer_click', { x: 10, y: 10 });
  assert.equal(r.failed, true);
  assert.match(r.text, /Nekuro's own window/);
  assert.ok(!d.calls.some((c) => c.op === 'click'), 'it clicked anyway');
});

test('a browser window is asked once per window, and a refusal stops the action', async () => {
  const d = fakeDesktop({ under: { pid: 60, process: 'vivaldi', title: 'Mail', hwnd: 11 } });
  const { call, asked } = runner(d, [{ allowed: true }]);
  assert.equal((await call('computer_click', { x: 10, y: 10 })).failed, false);
  assert.equal((await call('computer_click', { x: 20, y: 20 })).failed, false);
  assert.equal(asked.length, 1, 'the same window was asked twice');
  assert.match(asked[0].title, /Qwen wants to click in Mail \(vivaldi\)/);
  assert.match(asked[0].image, /^data:image\/jpeg;base64,/);

  const d2 = fakeDesktop({ under: { pid: 61, process: 'WindowsTerminal', title: 'Terminal', hwnd: 12 } });
  const second = runner(d2, [{ allowed: false }]);
  const r = await second.call('computer_click', { x: 10, y: 10 });
  assert.equal(r.failed, true);
  assert.match(r.text, /did not allow/);
  assert.ok(!d2.calls.some((c) => c.op === 'click'));
});

test('typing into a password field asks every time', async () => {
  const d = fakeDesktop({ focus: { pid: 70, process: 'someapp', title: 'Sign in', hwnd: 21, password: true } });
  const { call, asked } = runner(d, [{ allowed: true }, { allowed: false }]);
  assert.equal((await call('computer_type', { text: 'abc' })).failed, false);
  const second = await call('computer_type', { text: 'abc' });
  assert.equal(second.failed, true);
  assert.equal(asked.length, 2);
  assert.equal(d.calls.filter((c) => c.op === 'type').length, 1);
});

test('a locked screen refuses every action with a clear reason', async () => {
  const d = fakeDesktop({ locked: true });
  const { call } = runner(d);
  const r = await call('computer_screenshot', {});
  assert.equal(r.failed, true);
  assert.match(r.text, /screen is locked/);
});

test('window kinds and the tool list', () => {
  assert.equal(windowKind('msedge.exe'), 'browser');
  assert.equal(windowKind('pwsh'), 'terminal');
  assert.equal(windowKind('notepad'), null);
  assert.deepEqual(computerToolDefinitions().map((t) => t.function.name), COMPUTER_TOOL_NAMES);
});
