// diff.test.js — line diff.

import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../src/core/diff.js';

function lines(text) {
  return text.split('\n');
}

test('diffLines: identical text has no hunks', () => {
  const d = diffLines('a\nb\nc', 'a\nb\nc');
  assert.equal(d.added, 0);
  assert.equal(d.removed, 0);
  assert.deepEqual(d.hunks, []);
});

test('diffLines: empty texts have no hunks', () => {
  const d = diffLines('', '');
  assert.deepEqual(d, { added: 0, removed: 0, hunks: [] });
});

test('diffLines: one inserted line', () => {
  const d = diffLines('a\nb\nc', 'a\nX\nb\nc');
  assert.equal(d.added, 1);
  assert.equal(d.removed, 0);
  assert.equal(d.hunks.length, 1);
  const h = d.hunks[0];
  assert.equal(h.oldStart, 1);
  assert.equal(h.newStart, 1);
  assert.deepEqual(h.lines, [
    { type: 'same', text: 'a' },
    { type: 'add', text: 'X' },
    { type: 'same', text: 'b' },
    { type: 'same', text: 'c' },
  ]);
});

test('diffLines: one removed line', () => {
  const d = diffLines('a\nb\nc', 'a\nc');
  assert.equal(d.added, 0);
  assert.equal(d.removed, 1);
  assert.deepEqual(d.hunks[0].lines, [
    { type: 'same', text: 'a' },
    { type: 'remove', text: 'b' },
    { type: 'same', text: 'c' },
  ]);
});

test('diffLines: hunks carry 3 lines of context', () => {
  const oldText = lines('1\n2\n3\n4\n5\n6\n7\n8\n9\n10').join('\n');
  const newText = lines('1\n2\n3\n4\nfive\n6\n7\n8\n9\n10').join('\n');
  const d = diffLines(oldText, newText);
  assert.equal(d.hunks.length, 1);
  const h = d.hunks[0];
  assert.equal(h.oldStart, 2);
  assert.equal(h.newStart, 2);
  assert.deepEqual(h.lines.map((l) => l.text), ['2', '3', '4', '5', 'five', '6', '7', '8']);
  assert.deepEqual(h.lines.map((l) => l.type), ['same', 'same', 'same', 'remove', 'add', 'same', 'same', 'same']);
});

test('diffLines: context is clipped at the edges of the file', () => {
  const d = diffLines('a\nb\nc\nd\ne', 'a\nb\nc\nd\nE');
  const h = d.hunks[0];
  assert.equal(h.oldStart, 2);
  assert.deepEqual(h.lines.map((l) => l.text), ['b', 'c', 'd', 'e', 'E']);
});

test('diffLines: changes far apart make separate hunks', () => {
  const oldLines = [];
  for (let i = 1; i <= 20; i++) oldLines.push(`line ${i}`);
  const newLines = oldLines.slice();
  newLines[1] = 'changed one';   // line 2
  newLines[11] = 'changed two';  // line 12
  const d = diffLines(oldLines.join('\n'), newLines.join('\n'));
  assert.equal(d.added, 2);
  assert.equal(d.removed, 2);
  assert.equal(d.hunks.length, 2);
  assert.equal(d.hunks[0].oldStart, 1);
  assert.equal(d.hunks[1].oldStart, 9);
});

test('diffLines: changes close together merge into one hunk', () => {
  const oldLines = [];
  for (let i = 1; i <= 20; i++) oldLines.push(`line ${i}`);
  const newLines = oldLines.slice();
  newLines[1] = 'changed one';  // line 2
  newLines[7] = 'changed two';  // line 8, gap of 5 same lines
  const d = diffLines(oldLines.join('\n'), newLines.join('\n'));
  assert.equal(d.hunks.length, 1);
  assert.equal(d.hunks[0].oldStart, 1);
});

test('diffLines: a new file and a deleted file', () => {
  const created = diffLines('', 'a\nb');
  assert.equal(created.added, 2);
  assert.equal(created.removed, 0);
  assert.equal(created.hunks.length, 1);
  assert.equal(created.hunks[0].oldStart, 1);
  assert.equal(created.hunks[0].newStart, 1);
  assert.deepEqual(created.hunks[0].lines, [
    { type: 'add', text: 'a' },
    { type: 'add', text: 'b' },
  ]);

  const deleted = diffLines('a\nb', '');
  assert.equal(deleted.added, 0);
  assert.equal(deleted.removed, 2);
  assert.deepEqual(deleted.hunks[0].lines, [
    { type: 'remove', text: 'a' },
    { type: 'remove', text: 'b' },
  ]);
});

test('diffLines: CRLF input is diffed as LF', () => {
  const d = diffLines('a\r\nb\r\nc', 'a\r\nB\r\nc');
  assert.equal(d.added, 1);
  assert.equal(d.removed, 1);
  assert.deepEqual(d.hunks[0].lines, [
    { type: 'same', text: 'a' },
    { type: 'remove', text: 'b' },
    { type: 'add', text: 'B' },
    { type: 'same', text: 'c' },
  ]);
});

test('diffLines: a trailing newline does not create a change', () => {
  const d = diffLines('a\nb\n', 'a\nb');
  assert.deepEqual(d, { added: 0, removed: 0, hunks: [] });
});

test('diffLines: a 5,000-line file with a few edits diffs in under 200 ms', () => {
  const oldLines = [];
  for (let i = 1; i <= 5000; i++) oldLines.push(`const value${i} = ${i};`);
  const newLines = oldLines.slice();
  newLines[2499] = 'const value2500 = 2500; // edited';
  newLines[4999] = 'const value5000 = 5000; // edited';
  newLines.splice(100, 0, 'const inserted = 1;');

  const started = process.hrtime.bigint();
  const d = diffLines(oldLines.join('\n'), newLines.join('\n'));
  const ms = Number(process.hrtime.bigint() - started) / 1e6;

  assert.equal(d.added, 3);
  assert.equal(d.removed, 2);
  assert.ok(ms < 200, `diff took ${ms} ms`);
});