import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { openFolders } from '../src/core/folders.js';

const win = path.win32;

async function setup() {
  const base = await fs.mkdtemp(win.join(os.tmpdir(), 'la-folders-'));
  const dataDir = win.join(base, 'data');
  const project = win.join(base, 'project');
  const other = win.join(base, 'other');
  await fs.mkdir(project);
  await fs.mkdir(other);
  return { base, dataDir, project, other };
}

async function open(ctx, extra = {}) {
  return openFolders({ dataDir: ctx.dataDir, protectedPaths: [], homeDir: null, ...extra });
}

test('folders: a fresh data folder starts empty', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  assert.deepEqual(folders.list(), []);
  await fs.mkdir(ctx.dataDir, { recursive: true });
  const again = await open(ctx);
  assert.deepEqual(again.list(), []);
});

test('folders: add, list, get and save', async () => {
  const ctx = await setup();
  const folders = await open(ctx);

  const added = await folders.add(ctx.project, { access: 'edit', autoRun: false });
  assert.equal(added.ok, true);
  assert.equal(typeof added.folder.id, 'string');
  assert.ok(added.folder.id.length > 0);
  assert.equal(added.folder.path, await fs.realpath(ctx.project));
  assert.equal(added.folder.name, 'project');
  assert.equal(added.folder.access, 'edit');
  assert.equal(added.folder.autoRun, false);

  const list = folders.list();
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['access', 'autoRun', 'id', 'moved', 'name', 'path', 'review']);

  const got = folders.get(added.folder.id);
  assert.equal(got.path, added.folder.path);
  assert.equal(folders.get('nope'), undefined);

  // Saved as JSON in the data folder, and read back on the next start.
  const raw = JSON.parse(await fs.readFile(win.join(ctx.dataDir, 'folders.json'), 'utf8'));
  assert.equal(raw.length, 1);
  assert.equal(raw[0].id, added.folder.id);

  const reopened = await open(ctx);
  assert.deepEqual(reopened.list(), list);
});

test('folders: adding the same folder twice updates it', async () => {
  const ctx = await setup();
  const folders = await open(ctx);

  const first = await folders.add(ctx.project, { access: 'read', autoRun: true });
  const second = await folders.add(ctx.project, { access: 'edit', autoRun: false });

  assert.equal(second.ok, true);
  assert.equal(second.folder.id, first.folder.id);
  assert.equal(folders.list().length, 1);
  assert.equal(folders.list()[0].access, 'edit');
  assert.equal(folders.list()[0].autoRun, false);

  // The same folder written with different letter case is the same folder.
  const real = await fs.realpath(ctx.project);
  const spelled = win.join(win.dirname(real), win.basename(real).toUpperCase());
  const third = await folders.add(spelled, { access: 'edit', autoRun: true });
  assert.equal(third.ok, true);
  assert.equal(third.folder.id, first.folder.id);
  assert.equal(folders.list().length, 1);
  assert.equal(folders.list()[0].path, real);
});

test('folders: two different folders are two entries', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  await folders.add(ctx.project, { access: 'read', autoRun: true });
  await folders.add(ctx.other, { access: 'edit', autoRun: false });
  assert.equal(folders.list().length, 2);
  assert.notEqual(folders.list()[0].id, folders.list()[1].id);
});

test('folders: update changes the options only', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'read', autoRun: true });
  const id = added.folder.id;

  const updated = await folders.update(id, { access: 'edit' });
  assert.equal(updated.ok, true);
  assert.equal(folders.get(id).access, 'edit');
  assert.equal(folders.get(id).autoRun, true);

  const turned = await folders.update(id, { autoRun: false });
  assert.equal(turned.ok, true);
  assert.equal(folders.get(id).autoRun, false);

  const bad = await folders.update(id, { access: 'write' });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /read/i);

  const badRun = await folders.update(id, { autoRun: 'yes' });
  assert.equal(badRun.ok, false);

  const nothing = await folders.update(id, {});
  assert.equal(nothing.ok, false);

  const unknown = await folders.update('nope', { access: 'edit' });
  assert.equal(unknown.ok, false);
  assert.match(unknown.reason, /nope/);

  const reopened = await open(ctx);
  assert.equal(reopened.get(id).access, 'edit');
  assert.equal(reopened.get(id).autoRun, false);
});

test('folders: remove takes away the permission, never the files', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'edit', autoRun: true });
  await fs.writeFile(win.join(ctx.project, 'app.js'), 'hello\n');

  const removed = await folders.remove(added.folder.id);
  assert.equal(removed.ok, true);
  assert.deepEqual(folders.list(), []);
  assert.equal(folders.get(added.folder.id), undefined);

  const again = await folders.remove(added.folder.id);
  assert.equal(again.ok, false);
  assert.match(again.reason, /no allowed folder/i);

  assert.equal(await fs.readFile(win.join(ctx.project, 'app.js'), 'utf8'), 'hello\n');
  const reopened = await open(ctx);
  assert.deepEqual(reopened.list(), []);
});

test('folders: list and get hand out copies', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'read', autoRun: true });
  const copy = folders.list()[0];
  copy.access = 'edit';
  assert.equal(folders.get(added.folder.id).access, 'read');
});

test('folders: a damaged list is renamed and starts empty', async () => {
  const ctx = await setup();
  await fs.mkdir(ctx.dataDir, { recursive: true });
  const file = win.join(ctx.dataDir, 'folders.json');
  await fs.writeFile(file, '{ not json', 'utf8');

  const folders = await open(ctx);
  assert.deepEqual(folders.list(), []);
  assert.ok(await fs.readFile(win.join(ctx.dataDir, 'folders.broken.json'), 'utf8'));
  assert.equal(await fs.stat(file).then(() => true, () => false), false);

  // It still works after the damage.
  const added = await folders.add(ctx.project, { access: 'edit', autoRun: true });
  assert.equal(added.ok, true);
  assert.equal(folders.list().length, 1);
});

test('folders: a list with a wrong entry is damaged too', async () => {
  const ctx = await setup();
  await fs.mkdir(ctx.dataDir, { recursive: true });
  const file = win.join(ctx.dataDir, 'folders.json');

  const bad = [
    [{ id: 'a', path: ctx.project, name: 'project', access: 'read' }],
    [{ id: 'a', path: ctx.project, name: 'project', access: 'read', autoRun: 'yes' }],
    [{ id: 'a', path: ctx.project, name: 'project', access: 'write', autoRun: true }],
    [{ path: ctx.project, name: 'project', access: 'read', autoRun: true }],
    'nope',
    { id: 'a' },
  ];

  for (const value of bad) {
    await fs.writeFile(file, JSON.stringify(value), 'utf8');
    const folders = await open(ctx);
    assert.deepEqual(folders.list(), [], `${JSON.stringify(value)} should be damaged`);
    assert.ok(await fs.stat(win.join(ctx.dataDir, 'folders.broken.json')).then(() => true, () => false));
  }
});

test('folders: a list entry that points at a protected folder is dropped on open', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'edit', autoRun: true });

  // folders.json is changed on disk: the entry now points at a protected
  // folder, and a second entry points inside a protected folder.
  const protectedDir = win.join(ctx.base, 'appdata', 'local-agent');
  await fs.mkdir(protectedDir, { recursive: true });
  const child = win.join(protectedDir, 'data');
  await fs.mkdir(child);
  const file = win.join(ctx.dataDir, 'folders.json');
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  raw.push({ id: 'b', path: protectedDir, name: 'local-agent', access: 'edit', autoRun: true });
  raw.push({ id: 'c', path: child, name: 'data', access: 'read', autoRun: true });
  await fs.writeFile(file, JSON.stringify(raw), 'utf8');

  const reopened = await open(ctx, { protectedPaths: [protectedDir] });
  const paths = reopened.list().map((entry) => entry.path);
  assert.equal(paths.length, 1, 'only the plain allowed folder stays');
  assert.equal(paths[0], await fs.realpath(ctx.project));
  assert.equal(reopened.get(added.folder.id).access, 'edit');

  // The good entries are kept even when the file is damaged apart from them.
  const reopened2 = await open(ctx, { protectedPaths: [protectedDir] });
  assert.equal(reopened2.list().length, 1);
});

test('folders: an allowed folder that cannot be found stays in the list', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'edit', autoRun: true });

  // The folder is moved away, as when its drive is disconnected.
  await fs.rename(ctx.project, win.join(ctx.base, 'moved'));

  const reopened = await open(ctx, { protectedPaths: [win.join(ctx.base, 'appdata')] });
  assert.equal(reopened.list().length, 1);
  assert.equal(reopened.list()[0].id, added.folder.id);
  assert.equal(reopened.list()[0].path, added.folder.path);
});

test('folders: add follows the folder rule', async () => {
  const ctx = await setup();
  const folders = await open(ctx);

  const protectedPaths = [ctx.project];
  const guarded = await openFolders({ dataDir: ctx.dataDir, protectedPaths, homeDir: null });
  const refused = await guarded.add(ctx.project, { access: 'edit', autoRun: true });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /inside/i);
  assert.deepEqual(guarded.list(), []);

  const home = win.join(ctx.base, 'home');
  await fs.mkdir(home);
  const withHome = await openFolders({ dataDir: ctx.dataDir, protectedPaths: [], homeDir: home });
  const homeRefused = await withHome.add(home, { access: 'edit', autoRun: true });
  assert.equal(homeRefused.ok, false);
  assert.match(homeRefused.reason, /home folder/i);

  const driveRoot = path.win32.parse(os.tmpdir()).root;
  const rootRefused = await folders.add(driveRoot, { access: 'edit', autoRun: true });
  assert.equal(rootRefused.ok, false);
  assert.match(rootRefused.reason, /drive root/i);

  const missing = await folders.add(win.join(ctx.base, 'nope'), { access: 'edit', autoRun: true });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /does not exist/);

  const badOptions = await folders.add(ctx.other, { access: 'write', autoRun: true });
  assert.equal(badOptions.ok, false);

  assert.deepEqual(folders.list(), []);
});

// The real location was pinned when the folder was added. If the folder is
// later replaced by a junction, it resolves somewhere else, and every tool
// would follow the junction. The list is checked again when it loads.
test('folders: a folder replaced by a link is marked moved when the list loads', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  const added = await folders.add(ctx.project, { access: 'edit', autoRun: true });
  assert.equal(folders.list()[0].moved, false);

  // The folder now resolves somewhere else: a junction took its place.
  const elsewhere = win.join(ctx.base, 'elsewhere');
  await fs.mkdir(elsewhere);
  const pinned = added.folder.path;
  const movedFolders = await open(ctx, {
    realpath: async (p) => (p === pinned ? elsewhere : fs.realpath(p)),
  });
  const entry = movedFolders.list()[0];
  assert.equal(entry.moved, true);
  assert.equal(entry.path, pinned, 'the pinned path stays in the list');

  // A folder that still resolves to itself is not moved.
  const again = await open(ctx);
  assert.equal(again.list()[0].moved, false);
});

// Allowed folders must not overlap: a folder added inside or around another
// would let an edit folder change files in a read-only folder inside it.
test('folders: allowed folders must not overlap', async () => {
  const ctx = await setup();
  const folders = await open(ctx);
  await folders.add(ctx.project, { access: 'read', autoRun: true });

  // A folder inside an allowed folder.
  const inner = win.join(ctx.project, 'inner');
  await fs.mkdir(inner);
  const inside = await folders.add(inner, { access: 'edit', autoRun: true });
  assert.equal(inside.ok, false);
  assert.match(inside.reason, /is inside/i);

  // A folder that contains an allowed folder.
  const around = await folders.add(ctx.base, { access: 'edit', autoRun: true });
  assert.equal(around.ok, false);
  assert.match(around.reason, /contains/i);

  // A sibling that only shares a beginning is fine.
  const sibling = win.join(ctx.base, 'proj2');
  await fs.mkdir(sibling);
  const ok = await folders.add(sibling, { access: 'edit', autoRun: true });
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(folders.list().length, 2);
});