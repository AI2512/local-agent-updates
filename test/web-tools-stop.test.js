// web-tools-stop.test.js — Stop ends a web step even when the browser never
// answers.
//
// A browser call that never settles once held a task for a whole night, and
// Stop waited for it too. The step must end at the stop, and a browser error
// must still come back as a failed step.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebExtension } from '../src/main/web/web-tools.js';

const never = () => new Promise(() => {});

function toolsWith(backend) {
  const ext = createWebExtension({ backends: { own: backend } });
  return ext.tools({ task: { id: 't1' }, folder: { path: 'C:\\f', access: 'edit' }, prefs: { browser: 'own', webAccess: true }, askPerson: () => null });
}

test('Stop ends a click that the browser never answers', async () => {
  const tools = toolsWith({ click: never });
  const controller = new AbortController();
  const step = tools.get('browser_click')({ callId: 'c1', args: { n: 3 }, signal: controller.signal, emit: () => {} });
  setTimeout(() => controller.abort(), 20);
  const result = await Promise.race([step, new Promise((r) => setTimeout(() => r('still waiting'), 2000))]);
  assert.deepEqual(result, { text: 'Stopped by the person.', failed: false });
});

test('Stop ends any web step that never answers', async () => {
  const tools = toolsWith({ open: never, read: never, scroll: never, screenshot: never, search: never });
  const calls = [
    ['browser_open', { url: 'https://example.com' }],
    ['browser_read', {}],
    ['browser_scroll', { direction: 'down' }],
    ['browser_screenshot', {}],
    ['web_search', { query: 'x' }],
  ];
  for (const [name, args] of calls) {
    const controller = new AbortController();
    const step = tools.get(name)({ callId: name, args, signal: controller.signal, emit: () => {} });
    controller.abort();
    const result = await Promise.race([step, new Promise((r) => setTimeout(() => r('still waiting'), 2000))]);
    assert.equal(result.text, 'Stopped by the person.', name);
  }
});

test('a browser error still comes back as a failed step', async () => {
  const tools = toolsWith({ click: async () => { throw new Error('No page is open in the browser.'); } });
  const controller = new AbortController();
  const result = await tools.get('browser_click')({ callId: 'c2', args: { n: 1 }, signal: controller.signal, emit: () => {} });
  assert.deepEqual(result, { text: 'No page is open in the browser.', failed: true });
});

test('a normal answer is unchanged and a later stop changes nothing', async () => {
  const page = { url: 'https://example.com', title: 'Example', text: 'Hello', part: 1, parts: 1, elements: [] };
  const tools = toolsWith({ read: async () => page });
  const controller = new AbortController();
  const result = await tools.get('browser_read')({ callId: 'c3', args: {}, signal: controller.signal, emit: () => {} });
  controller.abort();
  assert.equal(result.failed, false);
  assert.match(result.text, /Example/);
});

test('a step works without a signal', async () => {
  const tools = toolsWith({ click: async () => { throw new Error('boom'); } });
  const result = await tools.get('browser_click')({ callId: 'c4', args: { n: 1 }, emit: () => {} });
  assert.deepEqual(result, { text: 'boom', failed: true });
});
