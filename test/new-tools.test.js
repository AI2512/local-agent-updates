// new-tools.test.js — the tools that came on 2026-12-15: find_files, view_image,
// lines around a search match, replace_all and the closest place of a failed
// edit, and a longer time limit for commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findFiles } from '../src/core/find-files.js';
import { searchText } from '../src/core/files.js';
import { closestPlace, occurrenceLines } from '../src/core/closest.js';
import { openChanges } from '../src/core/changes.js';
import { createToolRunner } from '../src/core/tools.js';
import { createPictureExtension } from '../src/main/picture-tool.js';

async function project(files) {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'new-tools-')));
  const root = path.join(tmp, 'project');
  await fs.mkdir(root);
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return { tmp, root };
}

// ---------------------------------------------------------------- find_files

test('find_files: by name in any folder, by path, newest first', async () => {
  const { root } = await project({ 'a.png': 'x', 'art/B.PNG': 'xx', 'art/deep/c.png': 'x'.repeat(3000), 'art/c.txt': '', 'node_modules/d.png': '' });
  await fs.utimes(path.join(root, 'a.png'), new Date('2026-01-01'), new Date('2026-01-01'));
  await fs.utimes(path.join(root, 'art/B.PNG'), new Date('2026-03-01'), new Date('2026-03-01'));
  await fs.utimes(path.join(root, 'art/deep/c.png'), new Date('2026-02-01'), new Date('2026-02-01'));
  const byName = (await findFiles(root, { glob: '*.png' })).text;
  assert.match(byName, /^3 files match "\*\.png":/);
  assert.match(byName, /art\/deep\/c\.png {2}\(3 KB, 2026-02-01 /);
  assert.ok(!byName.includes('node_modules'));
  const newest = (await findFiles(root, { glob: '*.png', newest: true })).text.split('\n');
  assert.deepEqual(newest.slice(1).map((l) => l.split('  ')[0]), ['art/B.PNG', 'art/deep/c.png', 'a.png']);
  const byPath = (await findFiles(root, { glob: 'art/*.png' })).text;
  assert.match(byPath, /^1 file matches/);
  assert.match((await findFiles(root, { glob: '*.gd', path: 'art' })).text, /^No file matches "\*\.gd" in art\./);
});

test('find_files: bad arguments and places outside the folder are refused', async () => {
  const { root } = await project({ 'a.txt': '' });
  assert.equal((await findFiles(root, {})).ok, false);
  assert.equal((await findFiles(root, { glob: '*', newest: 'yes' })).ok, false);
  assert.equal((await findFiles(root, { glob: '*', path: '..' })).ok, false);
  assert.match((await findFiles(root, { glob: '*', path: 'a.txt' })).reason, /not a folder/);
});

test('find_files: many matches are counted, at most 200 are shown', async () => {
  const { root } = await project(Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`f${i}.dat`, ''])));
  const lines = (await findFiles(root, { glob: '*.dat' })).text.split('\n');
  assert.equal(lines.length, 202);
  assert.match(lines[0], /^230 files match/);
  assert.match(lines[201], /30 more are not shown/);
});

// ---------------------------------------------------------------- search_text

test('search_text: lines around a match, without repeating shared ones', async () => {
  const { root } = await project({ 'a.txt': 'one\ntwo\nHIT\nfour\nHIT again\nsix\nseven\neight\nnine\nHIT last\n', 'b.txt': 'x\nHIT b\n' });
  const result = await searchText(root, { query: 'HIT', context: 1 });
  assert.deepEqual(result.text.split('\n'), [
    'a.txt-2- two', 'a.txt:3: HIT', 'a.txt-4- four', 'a.txt:5: HIT again', 'a.txt-6- six', '--',
    'a.txt-9- nine', 'a.txt:10: HIT last', '--', 'b.txt-1- x', 'b.txt:2: HIT b',
  ]);
  assert.deepEqual((await searchText(root, { query: 'HIT last' })).text, 'a.txt:10: HIT last');
  assert.equal((await searchText(root, { query: 'x', context: 11 })).ok, false);
});

// ---------------------------------------------------------------- edit_file

test('the closest place: other spaces, a changed line, line numbers, nothing close', () => {
  const file = 'func a():\n\tvar x = 1\n\treturn x\n\nfunc b():\n\tvar y = 2\n\tprint(y)\n\treturn y\n';
  assert.match(closestPlace(file, 'func a():\n    var x = 1\n    return x'), /lines 1 to 3\. It differs only in its spaces or tabs\..*exactly:\nfunc a\(\):\n\tvar x = 1\n\treturn x$/s);
  assert.match(closestPlace(file, 'func b():\n\tvar y = 3\n\tprint(y)\n\treturn y\n'), /lines 5 to 8\. 3 of 4 lines are the same\./);
  assert.match(closestPlace(file, ' 5  func b():\n 6  \tvar y = 2'), /line numbers of read_file/);
  assert.equal(closestPlace(file, 'nothing like this'), '');
  assert.equal(closestPlace(file, '\n\n'), '');
  assert.deepEqual(occurrenceLines('a\nb a\na\n', 'a'), [1, 2, 3]);
});

test('edit_file: replace_all changes every place and keeps CRLF; without it the lines are named', async () => {
  const { tmp, root } = await project({ 'a.gd': 'speed = 1\r\nmove(speed)\r\nend(speed)\r\n' });
  const changes = await openChanges({ dataDir: path.join(tmp, 'data') });
  const refused = await changes.proposeEdit({ taskId: 't', root, path: 'a.gd', oldText: 'speed', newText: 'pace' });
  assert.match(refused.reason, /found 3 times in a\.gd, at lines 1, 2, 3\. .*replace_all/);
  const all = await changes.proposeEdit({ taskId: 't', root, path: 'a.gd', oldText: 'speed', newText: 'pace', replaceAll: true });
  assert.equal(all.ok, true, all.reason);
  assert.equal((await changes.apply(all.change.id)).ok, true);
  assert.equal(await fs.readFile(path.join(root, 'a.gd'), 'utf8'), 'pace = 1\r\nmove(pace)\r\nend(pace)\r\n');
  assert.equal((await changes.undo(all.change.id)).ok, true);
  assert.equal(await fs.readFile(path.join(root, 'a.gd'), 'utf8'), 'speed = 1\r\nmove(speed)\r\nend(speed)\r\n');
  const missed = await changes.proposeEdit({ taskId: 't', root, path: 'a.gd', oldText: 'speed = 1\nmove( speed )\nend(speed)', newText: '' });
  assert.match(missed.reason, /2 of 3 lines are the same.*\nspeed = 1\nmove\(speed\)\nend\(speed\)$/s);
});

// ---------------------------------------------------------------- run_command

async function commands({ timedOut = false } = {}) {
  const { tmp, root } = await project({});
  const specs = [];
  const events = [];
  const runTool = createToolRunner({
    folder: { path: root, access: 'edit', autoRun: true }, taskId: 't', changes: await openChanges({ dataDir: path.join(tmp, 'data') }),
    runner: { run: async (spec) => { specs.push(spec); return { ok: !timedOut, exitCode: timedOut ? null : 0, text: '', timedOut, stopped: false }; } },
    classify: async () => ({ mode: 'ask', why: 'x' }), checkSyntax: async () => ({ mode: 'refuse' }), baseEnv: {},
    askPerson: async () => ({ allowed: true }), isAcceptAll: () => false, onEvent: (e) => events.push(e),
  });
  return { specs, events, run: (args) => runTool({ callId: 'c', name: 'run_command', args }) };
}

test('run_command: 120 seconds unless asked for more, and the card gets to know', async () => {
  const c = await commands();
  await c.run({ command: 'dir' });
  await c.run({ command: 'build', timeout_seconds: 1800 });
  assert.deepEqual(c.specs.map((s) => s.timeoutMs), [120000, 1800000]);
  assert.deepEqual(c.events.filter((e) => e.type === 'approval').map((e) => e.request.seconds), [undefined, 1800]);
  for (const bad of [0, 3601, 1.5, '60']) assert.equal((await c.run({ command: 'x', timeout_seconds: bad })).failed, true);
  assert.equal(c.specs.length, 2);
});

test('run_command: a command that was cut off says how to give it more time', async () => {
  const c = await commands({ timedOut: true });
  assert.match((await c.run({ command: 'import' })).text, /timed out after 120 seconds.*larger timeout_seconds \(at most 3600\)/);
  assert.doesNotMatch((await c.run({ command: 'import', timeout_seconds: 3600 })).text, /larger timeout/);
});

// ---------------------------------------------------------------- view_image

function picture({ width = 100, height = 50, empty = false } = {}) {
  const made = [];
  const image = (w, h) => ({
    isEmpty: () => empty, getSize: () => ({ width: w, height: h }), toPNG: () => Buffer.from('png'), toJPEG: () => Buffer.from('jpg'),
    resize: (size) => { made.push(size); return image(w, h); },
  });
  return { made, open: () => image(width, height) };
}

test('view_image: a picture of the folder reaches the model, made smaller when it is large', async () => {
  const { root } = await project({ 'shots/menu.png': 'x', 'big.JPG': 'x', 'notes.txt': 'x', 'a.tga': 'x' });
  const folder = { path: root, access: 'edit' };
  const tool = (p, extra = {}) => createPictureExtension({ openImage: p.open, ...extra }).tools({ folder, prefs: {} }).get('view_image');
  const small = await tool(picture())({ args: { path: 'shots/menu.png' } });
  assert.deepEqual(small.images, [`data:image/png;base64,${Buffer.from('png').toString('base64')}`]);
  assert.match(small.text, /shots\/menu\.png \(100 x 50 pixels, 1 bytes\)/);
  const big = picture({ width: 1080, height: 2400 });
  assert.match((await tool(big)({ args: { path: 'big.JPG' } })).images[0], /^data:image\/jpeg;base64,/);
  assert.deepEqual(big.made, [{ height: 1280 }]);
  for (const [args, why] of [[{}, /missing/], [{ path: 'a.tga' }, /Convert it/], [{ path: 'no.png' }, /does not exist/], [{ path: '..\\x.png' }, /./]]) {
    const r = await tool(picture())({ args });
    assert.equal(r.failed, true);
    assert.match(r.text, why);
    assert.equal(r.images, undefined);
  }
  assert.match((await tool(picture({ empty: true }))({ args: { path: 'shots/menu.png' } })).text, /not a picture that can be opened/);
  assert.match((await tool(picture(), { canSee: async () => false })({ args: { path: 'shots/menu.png' } })).text, /without its vision file/);
});

test('view_image: outside the folder only with full access, and never past the read guard', async () => {
  const { tmp, root } = await project({});
  await fs.writeFile(path.join(tmp, 'outside.png'), 'x');
  await fs.writeFile(path.join(tmp, 'secret.png'), 'x');
  const readGuard = { check: (p) => (p.endsWith('secret.png') ? 'a secret' : null) };
  const ext = createPictureExtension({ openImage: picture().open, readGuard });
  const tool = (prefs) => ext.tools({ folder: { path: root }, prefs }).get('view_image');
  assert.equal((await tool({})({ args: { path: path.join(tmp, 'outside.png') } })).failed, true);
  assert.equal((await tool({ fullAccess: true })({ args: { path: path.join(tmp, 'outside.png') } })).failed, false);
  assert.match((await tool({ fullAccess: true })({ args: { path: path.join(tmp, 'secret.png') } })).text, /blocked list/);
});
