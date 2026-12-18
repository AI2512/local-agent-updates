// Tests for tasks.js: saved tasks, newest first, crash-safe saving and a
// damaged task file that does not break the list.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { openTasks } from '../src/core/tasks.js';

async function tmpDir(name) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), `tasks-${name}-`));
  return path.join(base, 'data');
}

// ------------------------------------------------- create and list

test('create makes a task titled with the first message cut to 60 characters', async () => {
  const dataDir = await tmpDir('create');
  const tasks = await openTasks({ dataDir });
  const long = 'Please refactor the whole application and also rewrite the tests for every module';
  const created = await tasks.create('folder-1', long);
  assert.equal(created.ok, true);
  assert.equal(created.task.title, long.slice(0, 60));
  assert.equal(created.task.folderId, 'folder-1');
  assert.equal(created.task.status, 'active');

  const short = await tasks.create('folder-1', 'Fix the bug');
  assert.equal(short.task.title, 'Fix the bug');

  const list = tasks.list('folder-1');
  assert.equal(list.length, 2);
  assert.equal(list[0].id, short.task.id, 'newest first');
  // The entry carries folderId so the window can list tasks under their folder.
  assert.deepEqual(Object.keys(list[0]).sort(), ['folderId', 'id', 'status', 'title', 'updatedAt']);
  assert.equal(list[0].folderId, 'folder-1');
});

test('list filters by folder and is newest first', async () => {
  const dataDir = await tmpDir('list');
  const tasks = await openTasks({ dataDir });
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const a = await tasks.create('folder-a', 'Task A');
  await wait();
  const b = await tasks.create('folder-b', 'Task B');
  await wait();
  const a2 = await tasks.create('folder-a', 'Task A again');

  const listA = tasks.list('folder-a');
  assert.deepEqual(listA.map((t) => t.id), [a2.task.id, a.task.id]);
  assert.equal(tasks.list('folder-b').length, 1);
  assert.equal(tasks.list('folder-b')[0].id, b.task.id);
  assert.equal(listA[1].status, 'active');

  // Saving a task updates its time, so it moves to the front.
  await wait();
  await tasks.save(a.task.id, { messages: [] });
  assert.deepEqual(tasks.list('folder-a').map((t) => t.id), [a.task.id, a2.task.id]);
});

// ------------------------------------------------- load and save

test('load and save round-trip the data', async () => {
  const dataDir = await tmpDir('roundtrip');
  const tasks = await openTasks({ dataDir });
  const created = await tasks.create('folder-1', 'Fix the bug');
  const id = created.task.id;

  const data = {
    messages: [{ role: 'user', content: 'Fix the bug' }],
    context: { ratio: 1.2, summary: { text: 'Goal: fix.', coveredCount: 4 } },
    status: 'done',
  };
  const saved = await tasks.save(id, data);
  assert.equal(saved.ok, true);

  const loaded = await tasks.load(id);
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.task.data, data);
  assert.equal(loaded.task.title, 'Fix the bug');
  assert.equal(loaded.task.status, 'done');

  // The same result after reopening.
  const tasks2 = await openTasks({ dataDir });
  const again = await tasks2.load(id);
  assert.deepEqual(again.task, loaded.task);
});

test('load, save and remove report missing tasks', async () => {
  const dataDir = await tmpDir('missing');
  const tasks = await openTasks({ dataDir });
  const missing = await tasks.load('nope');
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /No task/);
  assert.equal((await tasks.save('nope', {})).ok, false);
  assert.equal((await tasks.remove('nope')).ok, false);

  const created = await tasks.create('folder-1', 'Task');
  assert.equal((await tasks.remove(created.task.id)).ok, true);
  assert.equal((await tasks.load(created.task.id)).ok, false);
  assert.equal(tasks.list('folder-1').length, 0);
});

test('create refuses a missing folder or title', async () => {
  const dataDir = await tmpDir('bad-create');
  const tasks = await openTasks({ dataDir });
  assert.equal((await tasks.create('', 'Task')).ok, false);
  assert.equal((await tasks.create('folder-1', '   ')).ok, false);
  assert.equal(tasks.list('folder-1').length, 0);
});

// ------------------------------------------------- damaged files

test('a damaged task file is set aside and does not break the list', async () => {
  const dataDir = await tmpDir('damaged');
  const tasks = await openTasks({ dataDir });
  const good = await tasks.create('folder-1', 'Good task');
  const dir = path.join(dataDir, 'tasks');

  // A file with broken JSON and one whose id does not match its name.
  await fs.writeFile(path.join(dir, 'broken-json.json'), '{{{ not json');
  await fs.writeFile(
    path.join(dir, 'wrong-id.json'),
    JSON.stringify({ id: 'other', folderId: 'folder-1', title: 'T', status: 'active', updatedAt: '2024-01-01T00:00:00.000Z', data: {} })
  );

  const tasks2 = await openTasks({ dataDir });
  const list = tasks2.list('folder-1');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, good.task.id);

  const names = await fs.readdir(dir);
  assert.ok(names.includes('broken-json.broken.json'));
  assert.ok(names.includes('wrong-id.broken.json'));
  assert.ok(!names.includes('broken-json.json'));

  // A broken file also ends with .json, so it must not be read and renamed
  // again on every start: no <id>.broken.broken.json may appear.
  const tasks3 = await openTasks({ dataDir });
  assert.equal(tasks3.list('folder-1').length, 1);
  const names3 = (await fs.readdir(dir)).sort();
  const expected3 = [
    'broken-json.broken.json',
    `${good.task.id}.json`,
    'wrong-id.broken.json',
  ].sort();
  assert.deepEqual(names3, expected3);
});

test('saving leaves no temporary files behind', async () => {
  const dataDir = await tmpDir('tmp');
  const tasks = await openTasks({ dataDir });
  const created = await tasks.create('folder-1', 'Task');
  await tasks.save(created.task.id, { messages: [1, 2, 3] });
  const names = await fs.readdir(path.join(dataDir, 'tasks'));
  assert.deepEqual(names, [`${created.task.id}.json`]);
});

// ------------------------------------------------- a file held open

// An antivirus scan, a backup or an indexer can hold a task file open: the
// read fails with EBUSY and the rename fails with EBUSY too. A file that
// cannot be read right now is not damaged, so it is skipped without being
// broken and the start goes on.
function busyError(code = 'EBUSY') {
  const err = new Error(`${code}: resource busy or locked`);
  err.code = code;
  return err;
}

test('a task file another program holds open is skipped, not broken', async () => {
  const dataDir = await tmpDir('busy');
  const tasks = await openTasks({ dataDir });
  const older = await tasks.create('folder-1', 'Older task');
  const newer = await tasks.create('folder-1', 'Newer task');
  const dir = path.join(dataDir, 'tasks');
  const held = path.join(dir, `${newer.task.id}.json`);

  // The newest file is held open: reading it fails with EBUSY and renaming
  // it fails with EBUSY too.
  const realRead = fs.readFile;
  const realRename = fs.rename;
  fs.readFile = async (file, ...rest) => {
    if (String(file) === held) throw busyError();
    return realRead(file, ...rest);
  };
  fs.rename = async (from, to) => {
    if (String(from) === held) throw busyError();
    return realRename(from, to);
  };
  try {
    const tasks2 = await openTasks({ dataDir });
    const list = tasks2.list('folder-1');
    assert.equal(list.length, 1);
    assert.equal(list[0].id, older.task.id);
  } finally {
    fs.readFile = realRead;
    fs.rename = realRename;
  }

  // The file is neither renamed nor removed.
  const names = await fs.readdir(dir);
  assert.ok(names.includes(`${newer.task.id}.json`));
  assert.ok(!names.some((n) => n.endsWith('.broken.json')));
  const content = JSON.parse(await fs.readFile(held, 'utf8'));
  assert.equal(content.id, newer.task.id);
});

test('a file that only refuses reading is not set aside', async () => {
  const dataDir = await tmpDir('busy-read');
  const tasks = await openTasks({ dataDir });
  const older = await tasks.create('folder-1', 'Older task');
  const newer = await tasks.create('folder-1', 'Newer task');
  const dir = path.join(dataDir, 'tasks');
  const held = path.join(dir, `${newer.task.id}.json`);

  // Only the read fails; a rename would succeed. The file must still not be
  // moved, because it is not damaged.
  const realRead = fs.readFile;
  fs.readFile = async (file, ...rest) => {
    if (String(file) === held) throw busyError('EPERM');
    return realRead(file, ...rest);
  };
  try {
    const tasks2 = await openTasks({ dataDir });
    assert.equal(tasks2.list('folder-1').length, 1);
  } finally {
    fs.readFile = realRead;
  }

  const names = await fs.readdir(dir);
  assert.ok(names.includes(`${newer.task.id}.json`), 'not renamed');
  assert.ok(!names.includes(`${newer.task.id}.broken.json`));
});

test('a damaged file whose rename is busy stays and does not throw', async () => {
  const dataDir = await tmpDir('busy-break');
  const tasks = await openTasks({ dataDir });
  const good = await tasks.create('folder-1', 'Good task');
  const dir = path.join(dataDir, 'tasks');
  const damaged = path.join(dir, 'damaged.json');
  await fs.writeFile(damaged, '{{{ not json');

  // The file really is damaged, but the rename to .broken.json fails with
  // EBUSY. The start must go on: the file stays and nothing is thrown.
  const realRename = fs.rename;
  fs.rename = async (from, to) => {
    if (String(from) === damaged) throw busyError();
    return realRename(from, to);
  };
  try {
    const tasks2 = await openTasks({ dataDir });
    assert.equal(tasks2.list('folder-1').length, 1);
  } finally {
    fs.rename = realRename;
  }

  const names = await fs.readdir(dir);
  assert.ok(names.includes('damaged.json'), 'the file stays');
  assert.ok(!names.includes('damaged.broken.json'));
});

test('rename changes the name on disk and keeps the place in the list', async () => {
  const dataDir = await tmpDir('rename');
  const tasks = await openTasks({ dataDir });
  const a = await tasks.create('f', 'Old name');
  await new Promise((r) => setTimeout(r, 5));
  const b = await tasks.create('f', 'Newer task');
  assert.equal((await tasks.rename(a.task.id, '  ')).ok, false);
  assert.equal((await tasks.rename('nope', 'x')).ok, false);
  assert.deepEqual(await tasks.rename(a.task.id, '  Night   check '), { ok: true, title: 'Night check' });
  assert.deepEqual(tasks.list('f').map((t) => t.id), [b.task.id, a.task.id]);
  assert.equal((await openTasks({ dataDir })).list('f')[1].title, 'Night check');
});
