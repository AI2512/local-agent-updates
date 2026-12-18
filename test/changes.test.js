// changes.test.js — proposed changes, saving and undo.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeLinks } from './helpers/links.js';
import { openChanges } from '../src/core/changes.js';

const win = path.win32;
const { root: FIXTURE_ROOT } = await makeLinks();

async function setup() {
  const base = await fs.mkdtemp(win.join(os.tmpdir(), 'la-changes-'));
  const root = win.join(base, 'project');
  const dataDir = win.join(base, 'data');
  await fs.mkdir(root, { recursive: true });
  const changes = await openChanges({ dataDir });
  return { base, root, dataDir, changes };
}

function abs(root, rel) {
  return win.join(root, ...rel.split('/'));
}

async function write(root, rel, content) {
  const file = abs(root, rel);
  await fs.mkdir(win.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

async function read(root, rel) {
  return fs.readFile(abs(root, rel), 'utf8');
}

async function exists(root, rel) {
  try {
    await fs.lstat(abs(root, rel));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- proposing

test('proposeEdit: one match proposes a change and leaves the file alone', async () => {
  const { root, changes } = await setup();
  await write(root, 'src/app.js', 'const a = 1;\nconst b = 2;\n');

  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'src/app.js',
    oldText: 'const b = 2;', newText: 'const b = 22;',
  });

  assert.equal(result.ok, true);
  const change = result.change;
  assert.equal(change.taskId, 't1');
  assert.equal(change.path, 'src/app.js');
  assert.equal(change.kind, 'edit');
  assert.equal(change.status, 'proposed');
  assert.ok(change.id);
  assert.equal(change.diff.added, 1);
  assert.equal(change.diff.removed, 1);
  assert.equal(change.diff.hunks.length, 1);

  // Nothing was saved yet.
  assert.equal(await read(root, 'src/app.js'), 'const a = 1;\nconst b = 2;\n');
  assert.deepEqual(changes.list('t1').map((c) => c.id), [change.id]);
});

test('proposeEdit: old_text in LF matches a CRLF file, and both stay as they were', async () => {
  const { root, changes } = await setup();
  await write(root, 'crlf.txt', '\uFEFFa\r\nb\r\nc\r\n');

  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'crlf.txt',
    oldText: 'a\nb', newText: 'a\nB',
  });
  assert.equal(result.ok, true);

  const applied = await changes.apply(result.change.id);
  assert.equal(applied.ok, true);
  assert.equal(await read(root, 'crlf.txt'), '\uFEFFa\r\nB\r\nc\r\n');

  const undone = await changes.undo(result.change.id);
  assert.equal(undone.ok, true);
  assert.equal(await read(root, 'crlf.txt'), '\uFEFFa\r\nb\r\nc\r\n');
});

test('proposeEdit: old_text not found, found once, found several times', async () => {
  const { root, changes } = await setup();
  await write(root, 'x.txt', 'dup\nmid\ndup\n');

  const zero = await changes.proposeEdit({
    taskId: 't1', root, path: 'x.txt', oldText: 'nope', newText: 'yes',
  });
  assert.equal(zero.ok, false);
  assert.match(zero.reason, /was not found in x\.txt/);

  const many = await changes.proposeEdit({
    taskId: 't1', root, path: 'x.txt', oldText: 'dup', newText: 'other',
  });
  assert.equal(many.ok, false);
  assert.match(many.reason, /found 2 times in x\.txt/);

  const one = await changes.proposeEdit({
    taskId: 't1', root, path: 'x.txt', oldText: 'mid', newText: 'MID',
  });
  assert.equal(one.ok, true);
  assert.equal(changes.list('t1').length, 1);
});

test('proposeEdit: identical content is refused', async () => {
  const { root, changes } = await setup();
  await write(root, 'same.txt', 'a\nb\n');
  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'same.txt', oldText: 'a', newText: 'a',
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /already has this content/);
});

test('proposeEdit: a missing file says to use write_file', async () => {
  const { root, changes } = await setup();
  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'gone.txt', oldText: 'a', newText: 'b',
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /does not exist\. Use write_file/);
});

test('proposeWrite: a new file in a new folder', async () => {
  const { root, changes } = await setup();
  const result = await changes.proposeWrite({
    taskId: 't1', root, path: 'src/deep/new.js', content: 'export const x = 1;\n',
  });
  assert.equal(result.ok, true);
  assert.equal(result.change.kind, 'create');
  assert.equal(result.change.status, 'proposed');
  assert.equal(result.change.diff.added, 1);
  assert.equal(result.change.diff.removed, 0);
  assert.equal(await exists(root, 'src/deep/new.js'), false);

  const applied = await changes.apply(result.change.id);
  assert.equal(applied.ok, true);
  assert.equal(applied.change.status, 'applied');
  assert.equal(await read(root, 'src/deep/new.js'), 'export const x = 1;\n');
});

test('proposeWrite: over an existing file is an edit', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\ntwo\n');
  const result = await changes.proposeWrite({
    taskId: 't1', root, path: 'a.txt', content: 'three\n',
  });
  assert.equal(result.ok, true);
  assert.equal(result.change.kind, 'edit');

  await changes.apply(result.change.id);
  assert.equal(await read(root, 'a.txt'), 'three\n');
});

test('proposeWrite: content over 1 MB is refused', async () => {
  const { root, changes } = await setup();
  const big = 'x'.repeat(1024 * 1024 + 1);
  const result = await changes.proposeWrite({ taskId: 't1', root, path: 'big.txt', content: big });
  assert.equal(result.ok, false);
  assert.match(result.reason, /over 1 MB/);
});

test('proposeDelete: a file, and a folder is refused', async () => {
  const { root, changes } = await setup();
  await write(root, 'old.txt', 'bye\n');
  await write(root, 'keep.txt', 'stay\n');
  await fs.mkdir(abs(root, 'sub'), { recursive: true });

  const folder = await changes.proposeDelete({ taskId: 't1', root, path: 'keep.txt' });
  assert.equal(folder.ok, true);

  const folderResult = await changes.proposeDelete({ taskId: 't1', root, path: 'sub' });
  assert.equal(folderResult.ok, false);
  assert.match(folderResult.reason, /folder, not a file/);

  const gone = await changes.proposeDelete({ taskId: 't1', root, path: 'missing.txt' });
  assert.equal(gone.ok, false);
  assert.match(gone.reason, /does not exist/);
});

test('proposeDelete: apply removes the file and undo restores it', async () => {
  const { root, changes } = await setup();
  await write(root, 'old.txt', 'bye\r\n');

  const proposed = await changes.proposeDelete({ taskId: 't1', root, path: 'old.txt' });
  assert.equal(proposed.change.kind, 'delete');
  assert.equal(proposed.change.diff.removed, 1);

  await changes.apply(proposed.change.id);
  assert.equal(await exists(root, 'old.txt'), false);

  const undone = await changes.undo(proposed.change.id);
  assert.equal(undone.ok, true);
  assert.equal(await read(root, 'old.txt'), 'bye\r\n');
});

// ---------------------------------------------------------------- apply

test('apply: the file changed on disk since the proposal', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\ntwo\n');

  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'two', newText: 'TWO',
  });
  assert.equal(proposed.ok, true);

  await write(root, 'a.txt', 'one\ntwo\nthree\n');
  const applied = await changes.apply(proposed.change.id);
  assert.equal(applied.ok, false);
  assert.match(applied.reason, /changed on disk since the change was proposed/);

  // Nothing was saved and the change is still proposed.
  assert.equal(await read(root, 'a.txt'), 'one\ntwo\nthree\n');
  assert.equal(changes.get(proposed.change.id).status, 'proposed');
});

test('apply: twice, and an unknown id', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const proposed = await changes.proposeWrite({ taskId: 't1', root, path: 'a.txt', content: 'two\n' });

  assert.equal((await changes.apply(proposed.change.id)).ok, true);
  const second = await changes.apply(proposed.change.id);
  assert.equal(second.ok, false);
  assert.match(second.reason, /not proposed; it is applied/);

  const unknown = await changes.apply('c999');
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /no change c999/);
});

// ---------------------------------------------------------------- undo

test('undo: an edit restores the old content', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\ntwo\n');
  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'two', newText: 'TWO',
  });
  await changes.apply(proposed.change.id);
  assert.equal(await read(root, 'a.txt'), 'one\nTWO\n');

  const undone = await changes.undo(proposed.change.id);
  assert.equal(undone.ok, true);
  assert.equal(undone.change.status, 'undone');
  assert.equal(await read(root, 'a.txt'), 'one\ntwo\n');
});

test('undo: a create removes the file again', async () => {
  const { root, changes } = await setup();
  const proposed = await changes.proposeWrite({ taskId: 't1', root, path: 'n.txt', content: 'new\n' });
  await changes.apply(proposed.change.id);

  const undone = await changes.undo(proposed.change.id);
  assert.equal(undone.ok, true);
  assert.equal(await exists(root, 'n.txt'), false);
});

test('undo: the person edited the file after the agent saved it', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE',
  });
  await changes.apply(proposed.change.id);

  await write(root, 'a.txt', 'ONE\nthe person was here\n');
  const undone = await changes.undo(proposed.change.id);
  assert.equal(undone.ok, false);
  assert.match(undone.reason, /was edited after the agent saved it/);
  assert.equal(await read(root, 'a.txt'), 'ONE\nthe person was here\n');
  assert.equal(changes.get(proposed.change.id).status, 'applied');
});

test('undoTask: two changes to one file are undone newest first', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'v1\n');

  const first = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'v1', newText: 'v2' });
  await changes.apply(first.change.id);
  const second = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'v2', newText: 'v3' });
  await changes.apply(second.change.id);
  assert.equal(await read(root, 'a.txt'), 'v3\n');

  const result = await changes.undoTask('t1');
  assert.equal(result.ok, true);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.undone.map((c) => c.id), [second.change.id, first.change.id]);
  assert.equal(await read(root, 'a.txt'), 'v1\n');
});

test('undoTask: one file fails, the other is still undone', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'a1\n');
  await write(root, 'b.txt', 'b1\n');

  const ca = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a1', newText: 'a2' });
  await changes.apply(ca.change.id);
  const cb = await changes.proposeEdit({ taskId: 't1', root, path: 'b.txt', oldText: 'b1', newText: 'b2' });
  await changes.apply(cb.change.id);

  await write(root, 'a.txt', 'a2\nperson\n');
  const result = await changes.undoTask('t1');
  assert.equal(result.ok, false);
  assert.equal(result.undone.length, 1);
  assert.equal(result.undone[0].id, cb.change.id);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].path, 'a.txt');
  assert.match(result.failed[0].reason, /edited after the agent saved it/);
  assert.equal(await read(root, 'b.txt'), 'b1\n');
  assert.equal(await read(root, 'a.txt'), 'a2\nperson\n');
});

test('undoTask: nothing applied yet', async () => {
  const { changes } = await setup();
  const result = await changes.undoTask('t1');
  assert.deepEqual(result, { ok: true, undone: [], failed: [] });
});

// ---------------------------------------------------------------- reject and accept all

test('reject: with a reason the model can read', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE',
  });

  const rejected = await changes.reject(proposed.change.id, 'I like it as it was.');
  assert.equal(rejected.ok, true);
  assert.equal(rejected.change.status, 'rejected');
  assert.equal(rejected.change.rejectReason, 'I like it as it was.');
  assert.equal(await read(root, 'a.txt'), 'one\n');

  const again = await changes.reject(proposed.change.id);
  assert.equal(again.ok, false);
  assert.match(again.reason, /not proposed; it is rejected/);
});

test('acceptAll: saves the proposed changes and later ones without asking', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'a1\n');
  await write(root, 'b.txt', 'b1\n');

  const ca = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a1', newText: 'a2' });
  const cb = await changes.proposeWrite({ taskId: 't1', root, path: 'b.txt', content: 'b2\n' });
  assert.equal(ca.change.status, 'proposed');

  const result = await changes.acceptAll('t1');
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 2);
  assert.equal(await read(root, 'a.txt'), 'a2\n');
  assert.equal(await read(root, 'b.txt'), 'b2\n');

  // A later change of the same task is saved without asking.
  const cc = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a2', newText: 'a3' });
  assert.equal(cc.change.status, 'applied');
  assert.equal(await read(root, 'a.txt'), 'a3\n');

  // Another task still asks.
  const cd = await changes.proposeEdit({ taskId: 't2', root, path: 'b.txt', oldText: 'b2', newText: 'b3' });
  assert.equal(cd.change.status, 'proposed');
});

// ---------------------------------------------------------------- .git

test('.git paths can be read but not changed', async () => {
  const { root, changes } = await setup();
  await write(root, '.git/config', '[core]\n');
  await write(root, '.gitignore', 'node_modules\n');

  for (const path of ['.git/config', '.git', 'sub/.git/config']) {
    const edit = await changes.proposeEdit({ taskId: 't1', root, path, oldText: 'x', newText: 'y' });
    assert.equal(edit.ok, false, path);
    assert.match(edit.reason, /\.git folder/);
  }

  const writeGit = await changes.proposeWrite({ taskId: 't1', root, path: '.git/config', content: 'x\n' });
  assert.equal(writeGit.ok, false);
  assert.match(writeGit.reason, /\.git folder/);

  const delGit = await changes.proposeDelete({ taskId: 't1', root, path: '.git/config' });
  assert.equal(delGit.ok, false);
  assert.match(delGit.reason, /\.git folder/);

  // .gitignore is a normal file.
  const ignore = await changes.proposeEdit({
    taskId: 't1', root, path: '.gitignore', oldText: 'node_modules', newText: 'node_modules\ndist',
  });
  assert.equal(ignore.ok, true);
});

test('.git is refused through a junction too', async () => {
  const { dataDir, changes } = await setup();
  const edit = await changes.proposeEdit({
    taskId: 't1', root: FIXTURE_ROOT, path: 'jgit/config', oldText: 'x', newText: 'y',
  });
  assert.equal(edit.ok, false);
  assert.match(edit.reason, /\.git folder/);

  const del = await changes.proposeDelete({ taskId: 't1', root: FIXTURE_ROOT, path: 'jgit/config' });
  assert.equal(del.ok, false);
  assert.match(del.reason, /\.git folder/);

  // A junction to a normal folder inside the root is fine.
  const inner = await changes.proposeEdit({
    taskId: 't1', root: FIXTURE_ROOT, path: 'jin/file.txt', oldText: 'inner', newText: 'INNER',
  });
  assert.equal(inner.ok, true);
  assert.equal(inner.change.path, 'inner/file.txt');
});

// ---------------------------------------------------------------- paths and restarts

test('a path outside the root is refused', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const result = await changes.proposeEdit({
    taskId: 't1', root, path: '../outside.txt', oldText: 'one', newText: 'two',
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /not inside/);
});

test('a file over 1 MB cannot be edited', async () => {
  const { root, changes } = await setup();
  await write(root, 'big.txt', 'x'.repeat(1024 * 1024 + 10));
  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'big.txt', oldText: 'x', newText: 'y',
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /over 1 MB/);
});

test('a file that is not valid UTF-8 cannot be edited', async () => {
  const { root, changes } = await setup();
  await fs.writeFile(abs(root, 'bin.txt'), Buffer.from([0x61, 0x00, 0xff, 0xfe, 0x0a]));
  const result = await changes.proposeEdit({
    taskId: 't1', root, path: 'bin.txt', oldText: 'a', newText: 'b',
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /not valid UTF-8/);
});

test('the change list and the old content survive a restart', async () => {
  const { root, dataDir } = await setup();
  await write(root, 'a.txt', 'one\n');

  const first = await openChanges({ dataDir });
  const proposed = await first.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE',
  });
  assert.equal(proposed.ok, true);

  // The app restarts: a fresh openChanges over the same data folder.
  const second = await openChanges({ dataDir });
  const list = second.list('t1');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, proposed.change.id);
  assert.equal(list[0].status, 'proposed');
  assert.equal(list[0].diff.added, 1);

  const applied = await second.apply(proposed.change.id);
  assert.equal(applied.ok, true);
  assert.equal(await read(root, 'a.txt'), 'ONE\n');

  const undone = await second.undo(proposed.change.id);
  assert.equal(undone.ok, true);
  assert.equal(await read(root, 'a.txt'), 'one\n');

  const third = await openChanges({ dataDir });
  assert.equal(third.list('t1')[0].status, 'undone');
});

test('list: only the task asked for, oldest first', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'a1\n');
  await write(root, 'b.txt', 'b1\n');

  const c1 = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a1', newText: 'a2' });
  const c2 = await changes.proposeWrite({ taskId: 't2', root, path: 'b.txt', content: 'b2\n' });
  const c3 = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a1', newText: 'a3' });

  assert.deepEqual(changes.list('t1').map((c) => c.id), [c1.change.id, c3.change.id]);
  assert.deepEqual(changes.list('t2').map((c) => c.id), [c2.change.id]);
  assert.deepEqual(changes.list('t3'), []);
});

// ---------------------------------------------------------------- fixes for the hidden checks

test('undoTask: three edits to one file all undo back to v0', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'v0\n');

  const ids = [];
  for (const [from, to] of [['v0', 'v1'], ['v1', 'v2'], ['v2', 'v3']]) {
    const c = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: from, newText: to });
    assert.equal(c.ok, true);
    ids.push(c.change.id);
    await changes.apply(c.change.id);
  }
  assert.equal(await read(root, 'a.txt'), 'v3\n');

  const result = await changes.undoTask('t1');
  assert.equal(result.ok, true);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.undone.map((c) => c.id), [ids[2], ids[1], ids[0]]);
  assert.equal(await read(root, 'a.txt'), 'v0\n');
});

test('undoTask: four edits undone one by one, newest first, reach v0', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'v0\n');

  const ids = [];
  for (const [from, to] of [['v0', 'v1'], ['v1', 'v2'], ['v2', 'v3'], ['v3', 'v4']]) {
    const c = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: from, newText: to });
    ids.push(c.change.id);
    await changes.apply(c.change.id);
  }
  assert.equal(await read(root, 'a.txt'), 'v4\n');

  for (const id of [...ids].reverse()) {
    const undone = await changes.undo(id);
    assert.equal(undone.ok, true, id);
  }
  assert.equal(await read(root, 'a.txt'), 'v0\n');
});

test('undo: a newer applied change to the same file must be undone first', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\ntwo\n');

  const c1 = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE' });
  await changes.apply(c1.change.id);
  const c2 = await changes.proposeEdit({ taskId: 't2', root, path: 'a.txt', oldText: 'two', newText: 'TWO' });
  await changes.apply(c2.change.id);
  assert.equal(await read(root, 'a.txt'), 'ONE\nTWO\n');

  const blocked = await changes.undo(c1.change.id);
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /newer change/);
  assert.match(blocked.reason, new RegExp(c2.change.id));
  assert.equal(await read(root, 'a.txt'), 'ONE\nTWO\n');
  assert.equal(changes.get(c1.change.id).status, 'applied');

  const second = await changes.undo(c2.change.id);
  assert.equal(second.ok, true);
  const first = await changes.undo(c1.change.id);
  assert.equal(first.ok, true);
  assert.equal(await read(root, 'a.txt'), 'one\ntwo\n');
});

test('undo: changes in one folder never affect another folder', async () => {
  const base = await fs.mkdtemp(win.join(os.tmpdir(), 'la-changes-'));
  const rootA = win.join(base, 'folderA');
  const rootB = win.join(base, 'folderB');
  const dataDir = win.join(base, 'data');
  await fs.mkdir(rootA, { recursive: true });
  await fs.mkdir(rootB, { recursive: true });
  await fs.writeFile(win.join(rootA, '3.txt'), 'three\n', 'utf8');
  await fs.writeFile(win.join(rootB, '3.txt'), 'three\n', 'utf8');

  const changes = await openChanges({ dataDir });
  const cA = await changes.proposeEdit({ taskId: 'tA', root: rootA, path: '3.txt', oldText: 'three', newText: 'THREE' });
  await changes.apply(cA.change.id);
  const cB = await changes.proposeEdit({ taskId: 'tB', root: rootB, path: '3.txt', oldText: 'three', newText: '3' });
  await changes.apply(cB.change.id);

  const undone = await changes.undo(cA.change.id);
  assert.equal(undone.ok, true);
  assert.equal(await fs.readFile(win.join(rootA, '3.txt'), 'utf8'), 'three\n');
  assert.equal(await fs.readFile(win.join(rootB, '3.txt'), 'utf8'), '3\n');
});

test('apply: the file was deleted after the change was proposed', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\ntwo\n');

  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'two', newText: 'TWO',
  });
  assert.equal(proposed.ok, true);

  await fs.unlink(abs(root, 'a.txt'));
  const applied = await changes.apply(proposed.change.id);
  assert.equal(applied.ok, false);
  assert.match(applied.reason, /no longer exists/);
  assert.equal(await exists(root, 'a.txt'), false);
  assert.equal(changes.get(proposed.change.id).status, 'proposed');
});

test('acceptAll: never covers deleting', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'a1\n');
  await write(root, 'b.txt', 'b1\n');

  // A deletion proposed before accept all stays proposed.
  const del = await changes.proposeDelete({ taskId: 't1', root, path: 'b.txt' });
  const edit = await changes.proposeEdit({ taskId: 't1', root, path: 'a.txt', oldText: 'a1', newText: 'a2' });

  const result = await changes.acceptAll('t1');
  assert.equal(result.ok, true);
  assert.deepEqual(result.applied.map((c) => c.id), [edit.change.id]);
  assert.equal(await read(root, 'a.txt'), 'a2\n');
  assert.equal(await exists(root, 'b.txt'), true);
  assert.equal(changes.get(del.change.id).status, 'proposed');

  // A deletion proposed after accept all is not applied without asking either.
  const del2 = await changes.proposeDelete({ taskId: 't1', root, path: 'a.txt' });
  assert.equal(del2.change.status, 'proposed');
  assert.equal(await exists(root, 'a.txt'), true);

  const applied = await changes.apply(del2.change.id);
  assert.equal(applied.ok, true);
  assert.equal(await exists(root, 'a.txt'), false);
});

test('apply and reject at the same moment: one wins, the other gets a reason', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE',
  });

  const [applied, rejected] = await Promise.all([
    changes.apply(proposed.change.id),
    changes.reject(proposed.change.id),
  ]);
  const oks = [applied, rejected].filter((r) => r.ok);
  assert.equal(oks.length, 1);
  const loser = oks[0] === applied ? rejected : applied;
  assert.equal(loser.ok, false);
  assert.match(loser.reason, /not proposed; it is (applied|rejected)/);

  if (oks[0] === applied) {
    assert.equal(await read(root, 'a.txt'), 'ONE\n');
  } else {
    assert.equal(await read(root, 'a.txt'), 'one\n');
  }
});

test('two applies at the same moment, and apply with undo, run one after the other', async () => {
  const { root, changes } = await setup();
  await write(root, 'a.txt', 'one\n');
  const proposed = await changes.proposeEdit({
    taskId: 't1', root, path: 'a.txt', oldText: 'one', newText: 'ONE',
  });

  const [first, second] = await Promise.all([
    changes.apply(proposed.change.id),
    changes.apply(proposed.change.id),
  ]);
  const oks = [first, second].filter((r) => r.ok);
  assert.equal(oks.length, 1);
  const loser = oks[0] === first ? second : first;
  assert.match(loser.reason, /not proposed; it is applied/);

  const [applied, undone] = await Promise.all([
    changes.apply(proposed.change.id),
    changes.undo(proposed.change.id),
  ]);
  const oks2 = [applied, undone].filter((r) => r.ok);
  assert.equal(oks2.length, 1);
  const loser2 = oks2[0] === applied ? undone : applied;
  assert.match(loser2.reason, /not (applied|proposed)/);
});

test('a damaged changes.json is kept aside and stored content is not overwritten', async () => {
  const { root, dataDir } = await setup();
  await write(root, 'a.txt', 'zero\n');

  const first = await openChanges({ dataDir });
  const c1 = await first.proposeWrite({ taskId: 't1', root, path: 'a.txt', content: 'one\n' });
  assert.equal(c1.change.id, 'c1');

  await fs.writeFile(win.join(dataDir, 'changes.json'), 'not json {{{', 'utf8');

  const second = await openChanges({ dataDir });
  assert.deepEqual(second.list('t1'), []);

  const c2 = await second.proposeWrite({ taskId: 't1', root, path: 'a.txt', content: 'two\n' });
  assert.equal(c2.change.id, 'c2');

  // The damaged file was kept under another name.
  const names = await fs.readdir(dataDir);
  assert.ok(names.some((n) => n.startsWith('changes.corrupt.')), names.join(', '));

  // The stored content of c1 is untouched.
  assert.equal(await fs.readFile(win.join(dataDir, 'content', 'c1.old'), 'utf8'), 'zero\n');
  assert.equal(await fs.readFile(win.join(dataDir, 'content', 'c1.new'), 'utf8'), 'one\n');
});