// home.test.js — the home screen: its words and sums, the days and tokens behind it
// (usage.js), the to-do list (todos.js) and the screen itself on the fake DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { costOf, firstFolder, greeting, heroText, moneyText, tokenText, whenText, STARTERS } from '../src/ui/home-text.js';
import { counted, dayOf, guessTask, openUsage, streakOf } from '../src/core/usage.js';
import { openTodos } from '../src/core/todos.js';
import { createHome } from '../src/ui/home-view.js';

async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'la-home-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('the top says what to do next', () => {
  const folder = { id: 'f1', name: 'demo' };
  assert.deepEqual(heroText(folder, [folder]), { line: 'What should we do in ', name: 'demo', add: false, starters: true });
  assert.match(heroText(null, [folder]).line, /Choose a folder on the left/);
  assert.equal(heroText(null, [folder]).add, false);
  assert.equal(heroText(null, []).line, "Choose a folder to work in. The agent's file tools can't open anything outside it.");
  assert.equal(heroText(null, []).add, true);
  assert.deepEqual(heroText({ ...folder, missing: true }, [folder]).starters, false);
  assert.deepEqual([3, 8, 14, 21].map(greeting), ['Still up?', 'Good morning', 'Good afternoon', 'Good evening']);
});

test('numbers and times are short', () => {
  assert.deepEqual([0, 999, 1000, 1500, 25400, 999600, 12.4e6, 2e9].map(tokenText), ['0', '999', '1K', '1.5K', '25K', '1M', '12M', '2B']);
  assert.deepEqual([0, 0.001, 1.5, 1234.5].map(moneyText), ['$0', 'under $0.01', '$1.50', '$1,235']);
  const now = Date.parse('2026-12-17T12:00:00Z');
  assert.deepEqual(['2026-12-17T11:59:40Z', '2026-12-17T11:30:00Z', '2026-12-17T07:00:00Z', '2026-12-16T11:00:00Z'].map((at) => whenText(at, now)), ['just now', '30 min ago', '5 h ago', 'yesterday']);
  assert.equal(whenText('nonsense', now), '');
});

test('what was still in memory costs its own, lower price', () => {
  const price = { read: 2, cached: 0.1, written: 10 };
  assert.equal(costOf(price, { read: 1e6, cached: 0, written: 0 }), 2);
  assert.equal(costOf(price, { read: 1e6, cached: 1e6, written: 1e5 }), 1.1);
});

test('the app opens in the folder that was worked in last', () => {
  const folders = [{ id: 'a' }, { id: 'b' }, { id: 'gone', missing: true }];
  assert.equal(firstFolder({ folders, tasks: [{ folderId: 'gone' }, { folderId: 'b' }] }), 'b');
  assert.equal(firstFolder({ folders, tasks: [] }), 'a');
  assert.equal(firstFolder({ folders: [], tasks: [] }), null);
});

test('every reply is counted on its day, and kept', async (t) => {
  const dataDir = await tmp(t);
  const now = () => new Date('2026-12-17T10:00:00');
  const usage = await openUsage({ dataDir, now, setTimer: () => null });
  const model = counted({ url: 'x', chat: async () => ({ text: 'hi', usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 60 }, completion_tokens: 20 } }) }, usage);
  assert.equal(model.url, 'x');
  assert.equal((await model.chat({})).text, 'hi');
  await model.chat({});
  usage.flush();
  const again = await openUsage({ dataDir, now, setTimer: () => null });
  const { total, daysUsed, streak, recent, guessed } = again.summary();
  assert.deepEqual(total, { read: 200, cached: 120, written: 40, replies: 2 });
  assert.deepEqual([daysUsed, streak, recent.length, recent.at(-1).read, guessed.replies], [1, 1, 14, 200, 0]);
});

test('a reply without numbers, or with strange ones, never breaks the answer', async (t) => {
  const usage = await openUsage({ dataDir: await tmp(t), setTimer: () => null });
  for (const strange of [undefined, null, 'x', { prompt_tokens: -5, completion_tokens: NaN }]) {
    assert.equal((await counted({ chat: async () => ({ text: 'ok', usage: strange }) }, usage).chat({})).text, 'ok');
  }
  assert.equal(usage.summary().total.read, 0);
});

test('the time before counting is guessed once, apart from the real numbers', async (t) => {
  const dataDir = await tmp(t);
  const now = () => new Date('2026-12-17T10:00:00');
  const data = { messages: [{ role: 'user', content: 'a'.repeat(300) }, { role: 'assistant', content: 'b'.repeat(30) }] };
  assert.deepEqual(guessTask(data), { read: 2700, cached: 0, written: 10, replies: 1 });
  assert.equal(guessTask(null).replies, 0);
  const usage = await openUsage({ dataDir, now, setTimer: () => null });
  const task = { createdAt: '2026-12-15T10:00:00', updatedAt: '2026-12-16T10:00:00', data };
  usage.guessPast([task]);
  usage.guessPast([task]);
  const first = usage.summary();
  assert.deepEqual([first.daysUsed, first.streak, first.guessed.read, first.total.read], [3, 3, 2700, 2700]);
  usage.flush();
  const again = await openUsage({ dataDir, now, setTimer: () => null });
  again.guessPast([task]);
  assert.equal(again.summary().guessed.read, 2700, 'the file exists now, so nothing is guessed again');
});

test('a damaged file is put aside, and a day off ends the row', async (t) => {
  const dataDir = await tmp(t);
  await fs.writeFile(path.join(dataDir, 'usage.json'), '{ broken');
  const usage = await openUsage({ dataDir, setTimer: () => null });
  assert.equal(usage.summary().total.read, 0);
  assert.ok((await fs.readdir(dataDir)).includes('usage.broken.json'));
  assert.equal(streakOf({ '2026-12-14': {}, '2026-12-16': {}, '2026-12-17': {} }, '2026-12-17'), 2);
  assert.equal(streakOf({ '2026-12-16': {} }, '2026-12-17'), 1, 'today has only begun');
  assert.equal(dayOf(new Date(2026, 0, 5)), '2026-01-05');
});

test('to-dos: added on top, done ones last, kept, and two quick clicks lose nothing', async (t) => {
  const dataDir = await tmp(t);
  const todos = await openTodos({ dataDir });
  await Promise.all([todos.add({ text: 'one' }), todos.add({ text: '  two\n lines ' }), todos.add({ text: 'three' })]);
  assert.deepEqual(todos.list().map((x) => x.text), ['three', 'two lines', 'one']);
  await todos.check({ id: todos.list()[0].id, done: true });
  assert.deepEqual((await openTodos({ dataDir })).list().map((x) => [x.text, x.done]), [['two lines', false], ['one', false], ['three', true]]);
  assert.deepEqual(await todos.add({ text: '  ' }), { ok: false, reason: 'The to-do is empty.' });
  await todos.clearDone();
  await todos.remove({ id: todos.list()[0].id });
  assert.deepEqual(todos.list().map((x) => x.text), ['one']);
  assert.deepEqual((await fs.readdir(dataDir)).filter((n) => n !== 'todos.json'), [], 'no half written file stays');
});

// ---------------------------------------------------------------- the screen

const STATE = { folders: [{ id: 'f1', name: 'demo' }], tasks: [{ id: 't1', folderId: 'f1', title: 'Fix it', status: 'done', updatedAt: new Date().toISOString() }], running: [] };

function makeHome(agent = {}) {
  installDom();
  const calls = [];
  const container = new FakeElement('div');
  const home = createHome({
    container, scroll: new FakeElement('div'), agent,
    onAddFolder: () => calls.push('add'), onOpenTask: (id) => calls.push(`open ${id}`), onStart: (text) => calls.push(text),
  });
  return { home, container, calls };
}

test('the home screen comes and goes, opens tasks and offers ways to begin', () => {
  const { home, container, calls } = makeHome();
  home.render({ shown: true, state: STATE, folder: STATE.folders[0] });
  assert.equal(home.isShown(), true);
  const starters = findAll(container, 'home-starters')[0].children;
  assert.deepEqual(starters.map((b) => b.textContent), STARTERS.map((s) => s.label));
  starters[2].click();
  findAll(container, 'home-task')[0].click();
  assert.deepEqual(calls, [STARTERS[2].text, 'open t1']);
  assert.equal(findAll(container, 'home-numbers').length, 0, 'the phone has no numbers');
  home.render({ shown: false, state: STATE, folder: STATE.folders[0] });
  assert.equal(container.childNodes.length, 0);
});

test('without a folder it offers Add folder, and only then', () => {
  const { home, container, calls } = makeHome();
  home.render({ shown: true, state: { ...STATE, folders: [], tasks: [] }, folder: undefined });
  const add = findAll(container, 'btn');
  assert.equal(add.length, 1);
  assert.match(add[0].textContent, /Add folder/);
  add[0].click();
  assert.deepEqual(calls, ['add']);
  home.render({ shown: true, state: STATE, folder: STATE.folders[0] });
  assert.equal(findAll(container, 'primary').length, 0);
});
