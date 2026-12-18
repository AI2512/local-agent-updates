// changelog.test.js — what is new: the list itself, who sees which part of it and when,
// the window after an update, and that older versions accept what an update holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { CHANGELOG, changesSince, newsLines, releaseText } from '../src/main/update/changelog.js';
import { PARTS, safePath } from '../src/main/update/bundle.js';
import { openSeen } from '../src/main/update/seen.js';
import { compareVersions, isVersion, markGood, writeState } from '../src/main/update/store.js';
import { createUpdateView } from '../src/ui/update-view.js';
import { stage } from '../scripts/release.mjs';

const PROJECT = path.resolve(import.meta.dirname, '..');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'la-changelog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('every version says what is new, the newest first, in short sentences', () => {
  CHANGELOG.forEach((entry, i) => {
    assert.ok(isVersion(entry.version) && /^\d{4}-\d{2}-\d{2}$/.test(entry.date));
    if (i > 0) assert.ok(compareVersions(CHANGELOG[i - 1].version, entry.version) > 0);
    assert.ok(entry.parts.length > 0);
    for (const part of entry.parts) {
      assert.ok(part.title && part.items.length > 0);
      for (const item of part.items) assert.ok(item.endsWith('.') && item.length <= 160, item);
    }
  });
  const { version } = JSON.parse(fs.readFileSync(path.join(PROJECT, 'package.json'), 'utf8'));
  assert.ok(CHANGELOG.some((entry) => entry.version === version), `nothing is written about version ${version}`);
});

test('only the versions after the one before are news', () => {
  const log = ['1.3.0', '1.2.0', '1.1.0'].map((version) => ({ version, parts: [{ title: 'New', items: [`${version} a.`, `${version} b.`] }] }));
  const of = (from, now) => changesSince(from, now, log).map((e) => e.version);
  assert.deepEqual(of('1.1.0', '1.3.0'), ['1.3.0', '1.2.0']);
  assert.deepEqual(of('1.1.0', '1.2.0'), ['1.2.0'], 'not what comes later');
  assert.deepEqual(of('1.2.0', '1.2.0'), []);
  assert.deepEqual(of('1.3.0', '1.2.0'), [], 'after going back');
  assert.deepEqual(newsLines(log[0]), ['1.3.0 a.', '1.3.0 b.']);
  assert.equal(releaseText(log[0]), '## New\n\n- 1.3.0 a.\n- 1.3.0 b.');
});

test('who comes from an older version sees the news until they have read them', (t) => {
  const root = path.join(tmp(t), 'app');
  writeState(root, { good: '1.0.0', trying: { version: '1.1.0', starts: 1 }, bad: [], lost: null });
  const first = openSeen({ root, version: '1.1.0', usedBefore: true });
  assert.equal(first.from(), '1.0.0');
  markGood(root, '1.1.0');
  assert.equal(openSeen({ root, version: '1.1.0', usedBefore: true }).from(), '1.0.0', 'closed without reading: again at the next start');
  const second = openSeen({ root, version: '1.1.0', usedBefore: true });
  second.done();
  assert.equal(second.from(), '1.1.0');
  assert.equal(openSeen({ root, version: '1.1.0', usedBefore: true }).from(), '1.1.0');
  assert.equal(openSeen({ root, version: '1.2.0', usedBefore: true }).from(), '1.1.0', 'and the next update again');
});

test('a new person is told nothing; tasks without any note mean an app from before 1.0.0', (t) => {
  const dir = tmp(t);
  assert.equal(openSeen({ root: path.join(dir, 'a'), version: '1.1.0', usedBefore: false }).from(), '1.1.0');
  assert.equal(openSeen({ root: path.join(dir, 'b'), version: '1.1.0', usedBefore: true }).from(), '0.0.0');
  fs.mkdirSync(path.join(dir, 'c'));
  fs.writeFileSync(path.join(dir, 'c', 'seen.json'), '{broken');
  assert.equal(openSeen({ root: path.join(dir, 'c'), version: '1.1.0', usedBefore: false }).from(), '1.1.0');
});

// What version 1.0.0 lets into its folder. The apps out there keep this list for ever.
test('an update holds only what version 1.0.0 accepts', async (t) => {
  assert.deepEqual(PARTS, ['src', 'extension', 'LocalAgent.apk', 'package.json']);
  const dir = path.join(tmp(t), 'app');
  await stage({ projectDir: PROJECT, version: '9.9.9', dir });
  for (const name of fs.readdirSync(dir)) assert.ok(PARTS.includes(name), `${name} would be refused`);
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) assert.ok(safePath(path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')), entry.name);
  }
});

function makeView(log, { lost = null } = {}) {
  const byId = installDom();
  const asked = [];
  const backdrop = new FakeElement('div');
  backdrop.hidden = true;
  const current = { ok: true, version: '1.1.0', ready: true, phase: 'idle', checkedAt: null, reason: null, whenFree: false, lost, update: null };
  const agent = { update: async (step) => { asked.push(step); return step === 'changelog' ? { ok: true, version: '1.1.0', ...log } : current; } };
  return { view: createUpdateView({ agent, backdrop, barButton: new FakeElement('button') }), backdrop, asked, byId };
}
const ENTRY = { version: '1.1.0', date: '2026-12-18', parts: [{ title: 'New', items: ['One.', 'Two.'] }, { title: 'Fixed', items: ['Three.'] }] };

test('after an update the window shows what is new, and closing it is remembered', async () => {
  const { backdrop, asked } = makeView({ fresh: [ENTRY], all: [ENTRY] });
  await flush();
  assert.equal(backdrop.hidden, false);
  assert.match(backdrop.textContent, /Welcome to 1\.1\.0/);
  assert.deepEqual(findAll(backdrop, 'changelog-part').map((n) => n.textContent), ['New', 'Fixed']);
  assert.equal(findAll(backdrop, 'changelog-items').flatMap((n) => n.children).length, 3);
  assert.ok(!asked.includes('seenChangelog'));
  findAll(backdrop, 'primary')[0].click();
  assert.equal(backdrop.hidden, true);
  assert.equal(asked.filter((s) => s === 'seenChangelog').length, 1);
});

test('nothing new shows nothing, and a failed update is told first', async () => {
  const quiet = makeView({ fresh: [], all: [ENTRY] });
  await flush();
  assert.equal(quiet.backdrop.hidden, true);
  const lost = makeView({ fresh: [ENTRY], all: [ENTRY] }, { lost: '1.2.0' });
  await flush();
  assert.match(lost.backdrop.textContent, /The update did not work/);
  assert.ok(!lost.asked.includes('changelog'));
});

test('from Settings every version can be read again, and that marks nothing', async () => {
  const older = { ...ENTRY, version: '1.0.0', date: '2026-12-16' };
  const { view, backdrop, asked } = makeView({ fresh: [], all: [ENTRY, older] });
  await flush();
  await view.openChangelog();
  assert.deepEqual(findAll(backdrop, 'changelog-name').map((n) => n.textContent), ['Version 1.1.0, 18 December 2026', 'Version 1.0.0, 16 December 2026']);
  findAll(backdrop, 'primary')[0].click();
  assert.ok(!asked.includes('seenChangelog'));
});
