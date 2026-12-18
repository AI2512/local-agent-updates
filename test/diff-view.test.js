// diff-view.test.js — the diff of a change on the fake DOM: line numbers,
// +/− signs, the counts, and the fold after 40 lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { renderDiff, diffCounts } from '../src/ui/diff-view.js';

installDom();

function makeDiff(lines) {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.type === 'add') added++;
    if (line.type === 'remove') removed++;
  }
  return { added, removed, hunks: [{ oldStart: 1, newStart: 1, lines }] };
}

function plainDiff(count) {
  const lines = [];
  for (let i = 0; i < count; i++) lines.push({ type: 'same', text: `line ${i}` });
  return makeDiff(lines);
}

test('diffCounts reads the counts and survives a missing diff', () => {
  assert.deepEqual(diffCounts({ added: 12, removed: 3 }), { added: 12, removed: 3 });
  assert.deepEqual(diffCounts(null), { added: 0, removed: 0 });
  assert.deepEqual(diffCounts({}), { added: 0, removed: 0 });
});

test('every line shows its numbers and its sign', () => {
  const diff = makeDiff([
    { type: 'same', text: 'a' },
    { type: 'remove', text: 'b' },
    { type: 'add', text: 'c' },
  ]);
  const wrap = renderDiff(diff);
  const rows = findAll(wrap, 'diff-line');
  assert.equal(rows.length, 3);
  // same: old 1, new 1; remove: old 2, new blank; add: old blank, new 3.
  assert.deepEqual(findAll(rows[0], 'diff-no-old')[0].textContent, '1');
  assert.deepEqual(findAll(rows[0], 'diff-no-new')[0].textContent, '1');
  assert.deepEqual(findAll(rows[1], 'diff-no-old')[0].textContent, '2');
  assert.deepEqual(findAll(rows[1], 'diff-no-new')[0].textContent, '');
  assert.deepEqual(findAll(rows[2], 'diff-no-old')[0].textContent, '');
  assert.deepEqual(findAll(rows[2], 'diff-no-new')[0].textContent, '2');
  assert.deepEqual(findAll(rows[0], 'diff-sign')[0].textContent, '');
  assert.deepEqual(findAll(rows[1], 'diff-sign')[0].textContent, '−');
  assert.deepEqual(findAll(rows[2], 'diff-sign')[0].textContent, '+');
  assert.deepEqual(findAll(rows[2], 'diff-text')[0].textContent, 'c');
});

test('a diff of 40 lines or fewer is never folded', () => {
  const wrap = renderDiff(plainDiff(40));
  assert.equal(findAll(wrap, 'diff-line').length, 40);
  assert.equal(findAll(wrap, 'diff-toggle').length, 0);
});

test('a long diff starts folded after 40 lines', () => {
  const wrap = renderDiff(plainDiff(50), { foldKey: 'k1' });
  const rows = findAll(wrap, 'diff-line');
  assert.equal(rows.length, 50);
  const rest = findAll(wrap, 'diff-rest')[0];
  assert.equal(rest.hidden, true);
  assert.equal(rest.children.length, 10);
  const toggle = findAll(wrap, 'diff-toggle')[0];
  assert.equal(toggle.textContent, 'Show all 50 lines');
});

test('the fold opens and closes, and keeps its state across rebuilds', () => {
  const container = new FakeElement('div');
  const view = { render: () => renderDiff(plainDiff(50), { foldKey: 'k2' }) };
  let wrap = view.render();
  container.append(wrap);
  let toggle = findAll(wrap, 'diff-toggle')[0];
  toggle.click();
  assert.equal(findAll(wrap, 'diff-rest')[0].hidden, false);
  assert.equal(toggle.textContent, 'Show fewer lines');

  // A rebuild with the same key keeps the diff open.
  wrap = view.render();
  container.append(wrap);
  assert.equal(findAll(wrap, 'diff-rest')[0].hidden, false);
  toggle = findAll(wrap, 'diff-toggle')[0];
  toggle.click();
  assert.equal(findAll(wrap, 'diff-rest')[0].hidden, true);
  assert.equal(toggle.textContent, 'Show all 50 lines');
});

test('a diff without a fold key still folds, but does not remember', () => {
  const wrap = renderDiff(plainDiff(45));
  const toggle = findAll(wrap, 'diff-toggle')[0];
  assert.equal(toggle.textContent, 'Show all 45 lines');
  toggle.click();
  assert.equal(findAll(wrap, 'diff-rest')[0].hidden, false);
});