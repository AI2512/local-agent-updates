import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { makeLinks } from './helpers/links.js';
import { listFiles, searchText, readFile, globToRegExp } from '../src/core/files.js';

const win = path.win32;

async function tmpDir(prefix) {
  return fs.mkdtemp(win.join(os.tmpdir(), prefix));
}

async function write(root, rel, content) {
  const file = win.join(root, ...rel.split('/'));
  await fs.mkdir(win.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
}

// base/app with files at several depths, plus one of every skipped folder.
async function makeProject() {
  const base = await tmpDir('la-files-');
  const root = win.join(base, 'app');
  const files = {
    'README.md': '# App\n',
    'package.json': '{"name":"app"}\n',
    'src/app.js': 'const a = 1;\nconst b = 2;\nconst c = 3;\n',
    'src/core/files.js': 'export const x = 1;\n',
    'src/core/deep/deeper/x.js': 'x\n',
    'docs/notes.txt': 'some notes\n',
    'node_modules/left-pad/index.js': 'pad\n',
    'dist/app.js': 'built\n',
    'build/out.txt': 'b\n',
    '.git/config': '[core]\n',
    '.venv/pyvenv.cfg': 'home = x\n',
    '__pycache__/a.pyc': 'pyc\n',
  };
  for (const [rel, content] of Object.entries(files)) await write(root, rel, content);
  await write(win.join(base, 'outside', 'x.js'), 'x.js', 'outside\n');
  return { base, root, realRoot: await fs.realpath(root) };
}

// ---------------------------------------------------------------- listFiles

test('listFiles: a tree two levels deep by default', async () => {
  const { root } = await makeProject();

  const result = await listFiles(root);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'app/',
    '  docs/',
    '    notes.txt',
    '  src/',
    '    core/',
    '    app.js',
    '  package.json',
    '  README.md',
  ].join('\n'));
});

test('listFiles: depth 0, 1 and 3', async () => {
  const { root } = await makeProject();

  const zero = await listFiles(root, { depth: 0 });
  assert.equal(zero.ok, true, zero.reason);
  assert.equal(zero.text, 'app/');

  const one = await listFiles(root, { depth: 1 });
  assert.equal(one.text, [
    'app/',
    '  docs/',
    '  src/',
    '  package.json',
    '  README.md',
  ].join('\n'));

  const three = await listFiles(root, { depth: 3 });
  assert.equal(three.text, [
    'app/',
    '  docs/',
    '    notes.txt',
    '  src/',
    '    core/',
    '      deep/',
    '      files.js',
    '    app.js',
    '  package.json',
    '  README.md',
  ].join('\n'));
});

test('listFiles: a path asked for with backslashes and dots', async () => {
  const { root } = await makeProject();

  const result = await listFiles(root, { path: 'src\\core\\..\\core', depth: 1 });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, 'src/core/\n  deep/\n  files.js');
});

test('listFiles: the skipped folders are not shown', async () => {
  const { root } = await makeProject();

  const result = await listFiles(root, { depth: 3 });
  assert.equal(result.ok, true, result.reason);
  for (const name of ['node_modules', '.git', 'dist', 'build', '.venv', '__pycache__', 'left-pad', 'pyc']) {
    assert.ok(!result.text.includes(name), `${name} should be skipped: ${result.text}`);
  }
  assert.ok(result.text.includes('src/core/deep') === false);
});

test('listFiles: a skipped folder asked for directly', async () => {
  const { root } = await makeProject();

  const modules = await listFiles(root, { path: 'node_modules' });
  assert.equal(modules.ok, true, modules.reason);
  assert.equal(modules.text, 'node_modules/\n  left-pad/\n    index.js');

  const git = await listFiles(root, { path: '.git' });
  assert.equal(git.ok, true, git.reason);
  assert.equal(git.text, '.git/\n  config');

  const deep = await listFiles(root, { path: 'src/core/deep', depth: 2 });
  assert.equal(deep.text, 'src/core/deep/\n  deeper/\n    x.js');
});

test('listFiles: the root itself', async () => {
  const { root, realRoot } = await makeProject();

  const dot = await listFiles(root, { path: '.', depth: 1 });
  const plain = await listFiles(root, { depth: 1 });
  assert.equal(dot.text, plain.text);
  assert.ok(dot.text.startsWith('app/'));
  assert.ok(realRoot.length > 0);
});

test('listFiles: at most 400 entries', async () => {
  const { root } = await makeProject();
  for (let i = 0; i < 500; i++) await write(root, `many/f${String(i).padStart(3, '0')}.txt`, 'x\n');

  const result = await listFiles(root, { path: 'many', depth: 1 });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines.length, 402);
  assert.equal(lines[0], 'many/');
  assert.match(lines[401], /cut at 400 entries/);
});

test('listFiles: a path outside the root is refused', async () => {
  const { root, base } = await makeProject();

  const up = await listFiles(root, { path: '../outside' });
  assert.equal(up.ok, false);
  assert.match(up.reason, /not inside/);

  const absolute = await listFiles(root, { path: win.join(base, 'outside') });
  assert.equal(absolute.ok, false);
  assert.match(absolute.reason, /not inside/);
});

test('listFiles: a file, a missing folder and bad arguments', async () => {
  const { root } = await makeProject();

  const file = await listFiles(root, { path: 'README.md' });
  assert.equal(file.ok, false);
  assert.match(file.reason, /is a file, not a folder/);

  const missing = await listFiles(root, { path: 'nope' });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /does not exist/);

  const depth = await listFiles(root, { depth: 1.5 });
  assert.equal(depth.ok, false);
  assert.match(depth.reason, /whole number/);

  const badPath = await listFiles(root, { path: 42 });
  assert.equal(badPath.ok, false);
  assert.match(badPath.reason, /must be text/);

  const badArgs = await listFiles(root, 'src');
  assert.equal(badArgs.ok, false);
  assert.match(badArgs.reason, /not an object/);
});

test('listFiles: links are listed but not followed', async (t) => {
  const base = await tmpDir('la-files-link-');
  const root = win.join(base, 'app');
  const inner = win.join(root, 'inner');
  await fs.mkdir(inner, { recursive: true });
  await write(root, 'inner/file.txt', 'hello\n');

  let made = null;
  for (const [args, label] of [[['/J', win.join(root, 'jin'), inner], 'junction'], [['/D', win.join(root, 'jin'), inner], 'symlink']]) {
    try {
      await fs.symlink(...args);
      made = label;
      break;
    } catch { /* try the next one */ }
  }
  if (!made) {
    t.skip('this process cannot create links');
    return;
  }

  const result = await listFiles(root, { depth: 1 });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, ['app/', '  inner/', `  jin (link, not followed)`].join('\n'));
  assert.ok(made);
});

const { root: FIXTURE_ROOT } = await makeLinks();

test('listFiles: links are named and not followed', async () => {
  const result = await listFiles(FIXTURE_ROOT, { depth: 1 });
  assert.equal(result.ok, true, result.reason);
  assert.ok(result.text.includes('inner/'), result.text);
  assert.ok(result.text.includes('jin (link, not followed)'), result.text);
  assert.ok(result.text.includes('jdead (link, not followed)'), result.text);
  assert.ok(result.text.includes('jout (link, not followed)'), result.text);
  assert.ok(!result.text.includes('.git'), result.text);
  assert.ok(!result.text.includes('file.txt'), result.text);

  // A link asked for directly is followed by resolveInside, so its target is listed.
  const jin = await listFiles(FIXTURE_ROOT, { path: 'jin' });
  assert.equal(jin.ok, true, jin.reason);
  assert.ok(jin.text.includes('file.txt'), jin.text);
});

// ---------------------------------------------------------------- readFile

test('readFile: numbered lines and the line count', async () => {
  const { root } = await makeProject();

  const result = await readFile(root, { path: 'src/app.js' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'src/app.js (3 lines)',
    '1  const a = 1;',
    '2  const b = 2;',
    '3  const c = 3;',
  ].join('\n'));
});

test('readFile: start_line and line_count', async () => {
  const { root } = await makeProject();

  const middle = await readFile(root, { path: 'src/app.js', start_line: 2, line_count: 1 });
  assert.equal(middle.text, [
    'src/app.js (3 lines, showing 2 to 2)',
    '2  const b = 2;',
  ].join('\n'));

  const whole = await readFile(root, { path: 'src/app.js', start_line: 2 });
  assert.equal(whole.text, [
    'src/app.js (3 lines, showing 2 to 3)',
    '2  const b = 2;',
    '3  const c = 3;',
  ].join('\n'));
});

test('readFile: the default is 400 lines', async () => {
  const { root } = await makeProject();
  const text = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
  await write(root, 'big.txt', text);

  const result = await readFile(root, { path: 'big.txt' });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines[0], 'big.txt (500 lines, showing 1 to 400)');
  assert.equal(lines.length, 401);
  assert.equal(lines[400], '400  line 400');

  const tail = await readFile(root, { path: 'big.txt', start_line: 480 });
  assert.equal(tail.text.split('\n')[0], 'big.txt (500 lines, showing 480 to 500)');
  assert.equal(tail.text.split('\n').length, 22);
});

test('readFile: a range past the end of the file', async () => {
  const { root } = await makeProject();

  const result = await readFile(root, { path: 'src/app.js', start_line: 10, line_count: 5 });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'src/app.js (3 lines)',
    'The file has 3 lines, so lines 10 to 14 are past the end.',
  ].join('\n'));

  const atEnd = await readFile(root, { path: 'src/app.js', start_line: 3 });
  assert.equal(atEnd.text, [
    'src/app.js (3 lines, showing 3 to 3)',
    '3  const c = 3;',
  ].join('\n'));
});

test('readFile: CRLF, a byte order mark and an empty file', async () => {
  const { root } = await makeProject();
  await write(root, 'crlf.txt', 'one\r\ntwo\r\nthree\r\n');
  await write(root, 'bom.txt', '\uFEFFhello\nworld\n');
  await write(root, 'empty.txt', '');

  const crlf = await readFile(root, { path: 'crlf.txt' });
  assert.equal(crlf.text, [
    'crlf.txt (3 lines)',
    '1  one',
    '2  two',
    '3  three',
  ].join('\n'));

  const bom = await readFile(root, { path: 'bom.txt' });
  assert.equal(bom.text, 'bom.txt (2 lines)\n1  hello\n2  world');

  const empty = await readFile(root, { path: 'empty.txt' });
  assert.equal(empty.ok, true, empty.reason);
  assert.equal(empty.text, 'empty.txt (0 lines)\nThe file is empty.');
});

test('readFile: Cyrillic text and a Cyrillic file name', async () => {
  const { root } = await makeProject();
  await write(root, 'docs/привет.txt', 'Привет, мир\nВторая строка\n');

  const result = await readFile(root, { path: 'docs/привет.txt' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'docs/привет.txt (2 lines)',
    '1  Привет, мир',
    '2  Вторая строка',
  ].join('\n'));

  const found = await searchText(root, { query: 'Вторая' });
  assert.equal(found.ok, true, found.reason);
  assert.equal(found.text, 'docs/привет.txt:2: Вторая строка');
});

test('readFile: a line over 2,000 characters is cut', async () => {
  const { root } = await makeProject();
  await write(root, 'long.txt', `${'x'.repeat(2500)}\nshort\n`);

  const result = await readFile(root, { path: 'long.txt' });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1].length, '1  '.length + 2000 + ' …[cut at 2,000 characters]'.length);
  assert.ok(lines[1].endsWith('…[cut at 2,000 characters]'));
  assert.equal(lines[2], '2  short');
});

test('readFile: a binary file is refused', async () => {
  const { root } = await makeProject();
  await write(root, 'image.bin', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a]));

  const result = await readFile(root, { path: 'image.bin' });
  assert.equal(result.ok, false);
  assert.match(result.reason, /binary/);
  assert.match(result.reason, /null byte/);
  assert.match(result.reason, /8,000/);
});

test('readFile: a null byte after the first 8,000 bytes is not checked', async () => {
  const { root } = await makeProject();
  const buf = Buffer.alloc(9000, 0x61);
  buf[8500] = 0;
  await write(root, 'late.bin', buf);

  const result = await readFile(root, { path: 'late.bin' });
  assert.equal(result.ok, true, result.reason);
  assert.match(result.text, /late\.bin \(1 lines\)/);
});

test('readFile: a path outside the root, a folder and bad arguments', async () => {
  const { root, base } = await makeProject();

  const up = await readFile(root, { path: '../outside/x.js' });
  assert.equal(up.ok, false);
  assert.match(up.reason, /not inside/);

  const absolute = await readFile(root, { path: win.join(base, 'outside', 'x.js') });
  assert.equal(absolute.ok, false);
  assert.match(absolute.reason, /not inside/);

  const folder = await readFile(root, { path: 'src' });
  assert.equal(folder.ok, false);
  assert.match(folder.reason, /is a folder, not a file/);

  const missing = await readFile(root, { path: 'nope.txt' });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /does not exist/);

  const noPath = await readFile(root, {});
  assert.equal(noPath.ok, false);
  assert.match(noPath.reason, /path argument is missing/);

  const badStart = await readFile(root, { path: 'src/app.js', start_line: 0 });
  assert.equal(badStart.ok, false);
  assert.match(badStart.reason, /start_line/);

  const badCount = await readFile(root, { path: 'src/app.js', line_count: -1 });
  assert.equal(badCount.ok, false);
  assert.match(badCount.reason, /line_count/);
});

// ---------------------------------------------------------------- searchText

test('searchText: file:line: text', async () => {
  const { root } = await makeProject();

  const result = await searchText(root, { query: 'const' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'src/core/files.js:1: export const x = 1;',
    'src/app.js:1: const a = 1;',
    'src/app.js:2: const b = 2;',
    'src/app.js:3: const c = 3;',
  ].join('\n'));
});

test('searchText: ignore_case', async () => {
  const { root } = await makeProject();

  const lower = await searchText(root, { query: 'NOTES' });
  assert.equal(lower.text, 'No lines matched "NOTES" in app.');

  const any = await searchText(root, { query: 'NOTES', ignore_case: true });
  assert.equal(any.text, 'docs/notes.txt:1: some notes');
});

test('searchText: a path, and the skipped folders', async () => {
  const { root } = await makeProject();

  const scoped = await searchText(root, { query: 'x', path: 'src/core' });
  assert.equal(scoped.text, [
    'src/core/deep/deeper/x.js:1: x',
    'src/core/files.js:1: export const x = 1;',
  ].join('\n'));

  const all = await searchText(root, { query: 'x' });
  assert.ok(!all.text.includes('node_modules'), all.text);
  assert.ok(!all.text.includes('.git/'), all.text);
  assert.ok(!all.text.includes('dist/'), all.text);

  const git = await searchText(root, { query: 'core', path: '.git' });
  assert.equal(git.text, '.git/config:1: [core]');
});

test('searchText: no matches', async () => {
  const { root } = await makeProject();

  const result = await searchText(root, { query: 'nothing here at all' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, 'No lines matched "nothing here at all" in app.');
});

test('searchText: the query is plain text, not a regular expression', async () => {
  const { root } = await makeProject();
  await write(root, 're.txt', 'a.c\nabc\n');

  const result = await searchText(root, { query: 'a.c' });
  assert.equal(result.text, 're.txt:1: a.c');
});

test('searchText: at most 100 matches', async () => {
  const { root } = await makeProject();
  await write(root, 'many.txt', Array.from({ length: 150 }, (_, i) => `needle ${i}`).join('\n') + '\n');

  const result = await searchText(root, { query: 'needle' });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines.length, 101);
  assert.equal(lines[0], 'many.txt:1: needle 0');
  assert.equal(lines[99], 'many.txt:100: needle 99');
  assert.match(lines[100], /at most 100 matches are shown/);
});

test('searchText: binary files and files over 1 MB are skipped', async () => {
  const { root } = await makeProject();
  await write(root, 'image.bin', Buffer.concat([Buffer.from('needle\n'), Buffer.alloc(100), Buffer.from([0, 1, 2])]));
  await write(root, 'huge.txt', `needle\n${'a'.repeat(1024 * 1024)}\n`);
  await write(root, 'small.txt', 'needle\n');

  const result = await searchText(root, { query: 'needle' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, 'small.txt:1: needle\n(1 file over 1 MB was not searched.)');
});

test('searchText: the time between files is checked', async () => {
  const { root } = await makeProject();
  for (let i = 1; i <= 20; i++) await write(root, `n/f${String(i).padStart(2, '0')}.txt`, `needle ${i}\n`);

  let clock = 0;
  const now = () => (clock += 1000);
  const result = await searchText(root, { query: 'needle', path: 'n' }, { now, timeLimitMs: 5000 });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines.length, 5);
  assert.equal(lines[0], 'n/f01.txt:1: needle 1');
  assert.equal(lines[3], 'n/f04.txt:1: needle 4');
  assert.match(lines[4], /stopped after 5 seconds and is incomplete/);

  // With the real clock the same search finishes.
  const full = await searchText(root, { query: 'needle', path: 'n' });
  assert.equal(full.text.split('\n').length, 20);
});

test('searchText: nothing matched before the time ran out', async () => {
  const { root } = await makeProject();
  for (let i = 1; i <= 10; i++) await write(root, `q/f${String(i).padStart(2, '0')}.txt`, `other ${i}\n`);

  let clock = 0;
  const now = () => (clock += 1000);
  const result = await searchText(root, { query: 'needle', path: 'q' }, { now, timeLimitMs: 5000 });
  assert.equal(result.ok, true, result.reason);
  assert.match(result.text, /incomplete/);
});

test('searchText: a path that is a file searches that one file', async () => {
  const { root } = await makeProject();
  await write(root, 'src/login.js', 'function login() {}\nfunction logout() {}\n');

  const result = await searchText(root, { query: 'function', path: 'src/login.js' });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.text, [
    'src/login.js:1: function login() {}',
    'src/login.js:2: function logout() {}',
  ].join('\n'));

  // The rules for big and binary files still apply; when the one file asked
  // for is skipped because of them, the result says so.
  await write(root, 'image.bin', Buffer.concat([Buffer.from('needle\n'), Buffer.from([0, 1, 2])]));
  const bin = await searchText(root, { query: 'needle', path: 'image.bin' });
  assert.equal(bin.ok, true, bin.reason);
  assert.match(bin.text, /image\.bin .*binary.*skipped/);

  await write(root, 'huge.txt', `needle\n${'a'.repeat(1024 * 1024)}\n`);
  const huge = await searchText(root, { query: 'needle', path: 'huge.txt' });
  assert.equal(huge.ok, true, huge.reason);
  assert.match(huge.text, /huge\.txt .*over 1 MB.*skipped/);
});

test('searchText: a match in a very long line is cut to 300 characters', async () => {
  const { root } = await makeProject();
  const word = 'needle';
  await write(root, 'min.js', `${'a'.repeat(400000)}${word}${'b'.repeat(400000)}\n`);

  const result = await searchText(root, { query: word });
  assert.equal(result.ok, true, result.reason);
  const lines = result.text.split('\n');
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith('min.js:1: '));
  const shown = lines[0].slice('min.js:1: '.length);
  assert.ok(shown.length <= 300, `the match is ${shown.length} characters long`);
  assert.ok(shown.includes(word), 'the window contains the match');
  assert.ok(shown.startsWith('…') && shown.endsWith('…'), 'both ends are marked as cut');

  // A short line is shown whole, with no ellipses.
  await write(root, 'short.txt', `before ${word} after\n`);
  const whole = await searchText(root, { query: word, path: 'short.txt' });
  assert.equal(whole.text, 'short.txt:1: before needle after');
});

test('searchText: the time limit covers collecting the files', async () => {
  const base = await tmpDir('la-files-time-');
  const root = win.join(base, 'app');
  for (let i = 0; i < 10; i++) await write(root, `t/f${i}.txt`, 'needle\n');

  let clock = 0;
  const now = () => (clock += 1000);
  const result = await searchText(root, { query: 'needle' }, { now, timeLimitMs: 5000 });
  assert.equal(result.ok, true, result.reason);
  // Collecting the files already used part of the time, so fewer files are
  // searched than a search that only timed between files would reach.
  const lines = result.text.split('\n');
  assert.equal(lines.length, 4, result.text);
  assert.equal(lines[0], 't/f0.txt:1: needle');
  assert.equal(lines[2], 't/f2.txt:1: needle');
  assert.match(lines[3], /stopped after 5 seconds and is incomplete/);
});

test('searchText: a path outside the root and bad arguments', async () => {
  const { root, base } = await makeProject();

  const up = await searchText(root, { query: 'x', path: '../outside' });
  assert.equal(up.ok, false);
  assert.match(up.reason, /not inside/);

  const absolute = await searchText(root, { query: 'x', path: win.join(base, 'outside') });
  assert.equal(absolute.ok, false);
  assert.match(absolute.reason, /not inside/);

  const noQuery = await searchText(root, {});
  assert.equal(noQuery.ok, false);
  assert.match(noQuery.reason, /query argument is missing/);

  const emptyQuery = await searchText(root, { query: '' });
  assert.equal(emptyQuery.ok, false);
  assert.match(emptyQuery.reason, /query argument is missing/);

  const badCase = await searchText(root, { query: 'x', ignore_case: 'yes' });
  assert.equal(badCase.ok, false);
  assert.match(badCase.reason, /ignore_case/);

  const file = await searchText(root, { query: 'App', path: 'README.md' });
  assert.equal(file.ok, true, file.reason);
  assert.equal(file.text, 'README.md:1: # App');
});

// ---------------------------------------------------------------- glob

test('globToRegExp: *, ** and ?', () => {
  const test1 = (pattern, value, expected) => {
    assert.equal(globToRegExp(pattern).test(value), expected, `${pattern} vs ${value}`);
  };
  test1('*.js', 'app.js', true);
  test1('*.js', 'src/app.js', false);
  test1('src/*.js', 'src/app.js', true);
  test1('src/*.js', 'src/core/app.js', false);
  test1('**/*.js', 'app.js', true);
  test1('**/*.js', 'src/core/app.js', true);
  test1('src/**/*.js', 'src/app.js', true);
  test1('src/**/*.js', 'src/core/deep/app.js', true);
  test1('src/**', 'src/core/deep/app.js', true);
  test1('a?.js', 'ab.js', true);
  test1('a?.js', 'abc.js', false);
  test1('a?.js', 'a/.js', false);
  test1('SRC/*.JS', 'src/app.js', true);
  test1('app.js', 'app.jsx', false);
  test1('app.js', 'xapp.js', false);
});

test('searchText: a glob', async () => {
  const { root } = await makeProject();

  const star = await searchText(root, { query: 'const', glob: 'src/*.js' });
  assert.equal(star.text, [
    'src/app.js:1: const a = 1;',
    'src/app.js:2: const b = 2;',
    'src/app.js:3: const c = 3;',
  ].join('\n'));

  const deep = await searchText(root, { query: 'x', glob: 'src/**/*.js' });
  assert.equal(deep.text, [
    'src/core/deep/deeper/x.js:1: x',
    'src/core/files.js:1: export const x = 1;',
  ].join('\n'));

  const question = await searchText(root, { query: 'const', glob: 'src/a??.js' });
  assert.equal(question.text, [
    'src/app.js:1: const a = 1;',
    'src/app.js:2: const b = 2;',
    'src/app.js:3: const c = 3;',
  ].join('\n'));

  const none = await searchText(root, { query: 'x', glob: '*.md' });
  assert.equal(none.text, 'No lines matched "x" in app.');
});

test('searchText: a glob that is too long or has too many wildcards', async () => {
  const { root } = await makeProject();

  const long = await searchText(root, { query: 'x', glob: `${'a'.repeat(97)}.js` });
  assert.equal(long.ok, true, long.reason);

  const tooLong = await searchText(root, { query: 'x', glob: 'a'.repeat(101) });
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.reason, /101 characters long; at most 100/);

  const six = await searchText(root, { query: 'x', glob: 'a*b*c*d*e*f*g.js' });
  assert.equal(six.ok, true, six.reason);

  const tooMany = await searchText(root, { query: 'x', glob: 'a*b*c*d*e*f*g*h.js' });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.reason, /7 wildcards; at most 6/);

  const empty = await searchText(root, { query: 'x', glob: '' });
  assert.equal(empty.ok, false);
  assert.match(empty.reason, /glob is empty/);

  const notText = await searchText(root, { query: 'x', glob: 42 });
  assert.equal(notText.ok, false);
  assert.match(notText.reason, /glob is not text/);
});