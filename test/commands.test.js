import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { makeLinks } from './helpers/links.js';
import { classifyCommand, syntaxCommand, scanForLinks, createGitKeyReader } from '../src/core/commands.js';
import { resolveInside } from '../src/core/paths.js';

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

// base/app with a git folder, a test file, a script file and a package.json
// whose test script is "node --test test/a.test.js".
async function makeProject() {
  const base = await tmpDir('la-cmd-');
  const root = win.join(base, 'app');
  await write(root, 'src/app.js', 'const a = 1;\n');
  await write(root, 'test/a.test.js', 'test("a", () => {});\n');
  await write(root, 'README.md', '# App\n');
  await write(root, 'package.json', JSON.stringify({ scripts: { test: 'node --test test/a.test.js' } }));
  await write(root, '.git/config', '[core]\n\tbare = false\n');
  await write(win.join(base, 'outside'), 'x.js', 'outside\n');
  return { base, root };
}

const SETTINGS = {
  nodePath: 'C:\\node\\node.exe',
  gitPath: 'C:\\Program Files\\Git\\cmd\\git.exe',
  nodeMajor: 26,
  modelStarter: 'C:\\app\\model-starter.cmd',
  modelUrl: 'http://127.0.0.1:8080',
};

const BASE_ENV = {
  SystemRoot: 'C:\\Windows',
  PATH: 'C:\\Windows;C:\\node',
  TEMP: 'C:\\Users\\me\\AppData\\Local\\Temp',
  TMP: 'C:\\Users\\me\\AppData\\Local\\Temp',
  GIT_DIR: 'leak',
  git_config_dir: 'leak',
};

const EMPTY_DIR = 'C:\\app\\data\\empty';
const EDIT_FOLDER = { access: 'edit', autoRun: true };
const cleanScan = async () => ({ clean: true });
const okKeys = async () => ['core.bare', 'core.repositoryformatversion'];

async function classify(command, root, overrides = {}) {
  return classifyCommand({
    command,
    root,
    folder: EDIT_FOLDER,
    settings: SETTINGS,
    emptyDir: EMPTY_DIR,
    baseEnv: BASE_ENV,
    readGitKeys: okKeys,
    scanForLinks: cleanScan,
    ...overrides,
  });
}

// ---------------------------------------------------------------- git rows

test('git status: hardened args, env and cwd', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root);

  assert.equal(r.mode, 'auto');
  assert.equal(r.exe, SETTINGS.gitPath);
  assert.deepEqual(r.args, [
    '--no-pager',
    `--git-dir=${win.join(root, '.git')}`,
    `--work-tree=${root}`,
    '-c', 'core.fsmonitor=false',
    '-c', `core.hooksPath=${EMPTY_DIR}`,
    'status', '--short', '--branch', '--ignore-submodules=all',
  ]);
  assert.equal(r.cwd, root);
  assert.equal(r.label, 'git status');
});

test('git status: env is the normal one without GIT_ variables, plus GIT_OPTIONAL_LOCKS', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root);

  assert.equal(r.env.GIT_OPTIONAL_LOCKS, '0');
  assert.equal(r.env.PATH, BASE_ENV.PATH);
  assert.equal(r.env.SystemRoot, 'C:\\Windows');
  assert.equal('GIT_DIR' in r.env, false);
  assert.equal('git_config_dir' in r.env, false);
});

test('git diff: hardened args', async () => {
  const { root } = await makeProject();
  const r = await classify('git diff', root);

  assert.equal(r.mode, 'auto');
  assert.deepEqual(r.args.slice(7), ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all']);
});

test('git diff --staged: hardened args', async () => {
  const { root } = await makeProject();
  const r = await classify('git diff --staged', root);

  assert.equal(r.mode, 'auto');
  assert.deepEqual(r.args.slice(7), ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--staged']);
});

test('git log: hardened args', async () => {
  const { root } = await makeProject();
  const r = await classify('git log', root);

  assert.equal(r.mode, 'auto');
  assert.deepEqual(r.args.slice(7), ['log', '--oneline', '--no-show-signature', '-n', '20']);
});

test('extra spaces are collapsed', async () => {
  const { root } = await makeProject();
  const r = await classify('   git \t status   ', root);

  assert.equal(r.mode, 'auto');
  assert.equal(r.label, 'git status');
});

test('upper-case GIT STATUS asks', async () => {
  const { root } = await makeProject();
  const r = await classify('GIT STATUS', root);

  assert.equal(r.mode, 'ask');
});

test('git status && del x asks', async () => {
  const { root } = await makeProject();
  const r = await classify('git status && del x', root);

  assert.equal(r.mode, 'ask');
});

test('git diff --no-index a b asks', async () => {
  const { root } = await makeProject();
  const r = await classify('git diff --no-index a b', root);

  assert.equal(r.mode, 'ask');
});

test('git -c x=y status asks', async () => {
  const { root } = await makeProject();
  const r = await classify('git -c x=y status', root);

  assert.equal(r.mode, 'ask');
});

test('a command with a line break is refused', async () => {
  const { root } = await makeProject();
  const r = await classify('git status\ngit diff', root);

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /line break/i);
});

test('an empty command is refused', async () => {
  const { root } = await makeProject();
  const r = await classify('   ', root);

  assert.equal(r.mode, 'refuse');
});

// ------------------------------------------------------- git conditions

test('an unusual git config key asks', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    readGitKeys: async () => ['core.bare', 'core.hooksPath'],
  });

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /core\.hooksPath/);
});

test('allowed key patterns: branch.*, remote.<name>.url and .fetch, any case', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    readGitKeys: async () => ['CORE.BARE', 'branch.main.remote', 'remote.origin.url', 'remote.origin.fetch'],
  });

  assert.equal(r.mode, 'auto');
});

test('remote.origin.push asks', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    readGitKeys: async () => ['remote.origin.push'],
  });

  assert.equal(r.mode, 'ask');
});

test('readGitKeys throwing means ask', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    readGitKeys: async () => {
      throw new Error('git config failed');
    },
  });

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /git config failed/);
});

test('each forbidden file in .git asks', async () => {
  const names = {
    '.git/commondir': 'commondir',
    '.git/config.worktree': 'config.worktree',
    '.git/objects/info/alternates': 'alternates',
  };
  for (const rel of Object.keys(names)) {
    const { root } = await makeProject();
    await write(root, rel, 'x\n');
    const r = await classify('git status', root);
    assert.equal(r.mode, 'ask', rel);
    assert.ok(r.why.includes(names[rel]), `${rel}: ${r.why}`);
  }
});

test('.git as a file asks', async () => {
  const { root } = await makeProject();
  await fs.rm(win.join(root, '.git'), { recursive: true });
  await write(root, '.git', 'gitdir: elsewhere\n');
  const r = await classify('git status', root);

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /\.git/);
});

// ------------------------------------------------------- node rows

test('node --test with no paths: locked args and env', async () => {
  const { root } = await makeProject();
  const r = await classify('node --test', root);

  assert.equal(r.mode, 'auto');
  assert.equal(r.exe, SETTINGS.nodePath);
  assert.deepEqual(r.args, [
    '--permission', '--no-experimental-sqlite', '--no-experimental-ffi',
    `--allow-fs-read=${root}`,
    '--allow-fs-read=<tmp>',
    '--allow-fs-write=<tmp>',
    '--test', '--test-isolation=none',
  ]);
  assert.deepEqual(r.env, { SystemRoot: 'C:\\Windows', TEMP: '<tmp>', TMP: '<tmp>' });
  assert.equal(r.cwd, root);
});

test('node --test with a test file path: the real location goes into the args, relative to the root', async () => {
  const { root } = await makeProject();
  const resolved = await resolveInside(root, 'test/a.test.js');
  assert.ok(resolved.ok);

  const r = await classify('node --test test/a.test.js', root);

  assert.equal(r.mode, 'auto');
  // In locked mode node --test does not find absolute paths, so the file is
  // given relative to the root, but it is still the checked real location.
  assert.equal(r.args[r.args.length - 1], win.relative(root, resolved.absPath));
});

test('node <file> replaces the test flags with the file', async () => {
  const { root } = await makeProject();
  const resolved = await resolveInside(root, 'src/app.js');
  assert.ok(resolved.ok);

  const r = await classify('node src/app.js', root);

  assert.equal(r.mode, 'auto');
  assert.deepEqual(r.args, [
    '--permission', '--no-experimental-sqlite', '--no-experimental-ffi',
    `--allow-fs-read=${root}`,
    '--allow-fs-read=<tmp>',
    '--allow-fs-write=<tmp>',
    resolved.absPath,
  ]);
});

test('node -e 1 asks', async () => {
  const { root } = await makeProject();
  const r = await classify('node -e 1', root);

  assert.equal(r.mode, 'ask');
});

test('node --test --allow-fs-write=* asks', async () => {
  const { root } = await makeProject();
  const r = await classify('node --test --allow-fs-write=*', root);

  assert.equal(r.mode, 'ask');
});

test('a path token that starts with a dash asks', async () => {
  const { root } = await makeProject();
  const r = await classify('node --test -foo', root);

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /dash/);
});

test('node ../x.js asks because the path is outside the root', async () => {
  const { root } = await makeProject();
  const r = await classify('node ../x.js', root);

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /not inside|outside/i);
});

test('node --test with a missing file asks', async () => {
  const { root } = await makeProject();
  const r = await classify('node --test nope.test.js', root);

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /does not exist/);
});

// ------------------------------------------------------- npm test

test('npm test runs the node command from the test script', async () => {
  const { root } = await makeProject();
  const resolved = await resolveInside(root, 'test/a.test.js');
  assert.ok(resolved.ok);

  const r = await classify('npm test', root);

  assert.equal(r.mode, 'auto');
  assert.equal(r.exe, SETTINGS.nodePath);
  assert.deepEqual(r.args, [
    '--permission', '--no-experimental-sqlite', '--no-experimental-ffi',
    `--allow-fs-read=${root}`,
    '--allow-fs-read=<tmp>',
    '--allow-fs-write=<tmp>',
    '--test', '--test-isolation=none', win.relative(root, resolved.absPath),
  ]);
  assert.deepEqual(r.env, { SystemRoot: 'C:\\Windows', TEMP: '<tmp>', TMP: '<tmp>' });
});

test('npm test -- --foo asks', async () => {
  const { root } = await makeProject();
  const r = await classify('npm test -- --foo', root);

  assert.equal(r.mode, 'ask');
});

test('npm run test asks', async () => {
  const { root } = await makeProject();
  const r = await classify('npm run test', root);

  assert.equal(r.mode, 'ask');
});

test('a pretest script makes npm test ask', async () => {
  const { root } = await makeProject();
  await write(root, 'package.json', JSON.stringify({
    scripts: { test: 'node --test test/a.test.js', pretest: 'node pre.js' },
  }));
  const r = await classify('npm test', root);

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /pretest/);
});

test('a posttest script makes npm test ask', async () => {
  const { root } = await makeProject();
  await write(root, 'package.json', JSON.stringify({
    scripts: { test: 'node --test test/a.test.js', posttest: 'node post.js' },
  }));
  const r = await classify('npm test', root);

  assert.equal(r.mode, 'ask');
});

test('a test script that is not a node form makes npm test ask', async () => {
  const { root } = await makeProject();
  await write(root, 'package.json', JSON.stringify({ scripts: { test: 'mocha' } }));
  const r = await classify('npm test', root);

  assert.equal(r.mode, 'ask');
});

test('a missing package.json makes npm test ask', async () => {
  const { root } = await makeProject();
  await fs.rm(win.join(root, 'package.json'));
  const r = await classify('npm test', root);

  assert.equal(r.mode, 'ask');
});

// ------------------------------------------------------- shared conditions

test('Node below 26: node commands ask, git still runs', async () => {
  const { root } = await makeProject();
  const settings = { ...SETTINGS, nodeMajor: 24 };

  const test1 = await classify('node --test', root, { settings });
  assert.equal(test1.mode, 'ask');
  assert.match(test1.why, /Node 26/);

  const file = await classify('node src/app.js', root, { settings });
  assert.equal(file.mode, 'ask');

  const npm = await classify('npm test', root, { settings });
  assert.equal(npm.mode, 'ask');

  const git = await classify('git status', root, { settings });
  assert.equal(git.mode, 'auto');
});

test('a link in the root makes every safe command ask', async () => {
  const { root } = await makeProject();
  const scan = async () => ({ clean: false, why: 'The folder holds the link or junction X.' });

  const git = await classify('git status', root, { scanForLinks: scan });
  assert.equal(git.mode, 'ask');
  assert.match(git.why, /link or junction/);

  const node = await classify('node --test', root, { scanForLinks: scan });
  assert.equal(node.mode, 'ask');
});

test('autoRun off makes safe commands ask', async () => {
  const { root } = await makeProject();
  const folder = { access: 'edit', autoRun: false };

  const r = await classify('git status', root, { folder });

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /autoRun off/);
});

// ------------------------------------------------------- read folders

test('a read folder: safe commands still run by themselves', async () => {
  const { root } = await makeProject();
  const folder = { access: 'read', autoRun: true };

  const r = await classify('git status', root, { folder });
  assert.equal(r.mode, 'auto');
});

test('a read folder: anything else is refused, not asked', async () => {
  const { root } = await makeProject();
  const folder = { access: 'read', autoRun: true };

  const r = await classify('git commit -m x', root, { folder });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /read access/);
});

test('a read folder with autoRun off refuses even safe commands', async () => {
  const { root } = await makeProject();
  const folder = { access: 'read', autoRun: false };

  const r = await classify('git status', root, { folder });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /autoRun off/);
});

test('a read folder: a safe form with a bad git config is refused', async () => {
  const { root } = await makeProject();
  const folder = { access: 'read', autoRun: true };

  const r = await classify('git status', root, {
    folder,
    readGitKeys: async () => ['core.hooksPath'],
  });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /core\.hooksPath/);
});

// ------------------------------------------------------- syntaxCommand

test('syntaxCommand: the locked shape for a .js file', async () => {
  const { root } = await makeProject();
  const resolved = await resolveInside(root, 'src/app.js');
  assert.ok(resolved.ok);

  const r = await syntaxCommand({ path: 'src/app.js', root, settings: SETTINGS, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'auto');
  assert.equal(r.exe, SETTINGS.nodePath);
  assert.deepEqual(r.args, [
    '--permission', '--no-experimental-sqlite', '--no-experimental-ffi',
    `--allow-fs-read=${resolved.absPath}`,
    '--check', resolved.absPath,
  ]);
  assert.deepEqual(r.env, { SystemRoot: 'C:\\Windows', TEMP: '<tmp>', TMP: '<tmp>' });
  assert.equal(r.cwd, root);
});

test('syntaxCommand: .mjs and .cjs are checked too', async () => {
  const { root } = await makeProject();
  await write(root, 'src/a.mjs', 'x\n');
  await write(root, 'src/b.cjs', 'x\n');

  const mjs = await syntaxCommand({ path: 'src/a.mjs', root, settings: SETTINGS, baseEnv: BASE_ENV });
  assert.equal(mjs.mode, 'auto');
  const cjs = await syntaxCommand({ path: 'src/b.cjs', root, settings: SETTINGS, baseEnv: BASE_ENV });
  assert.equal(cjs.mode, 'auto');
});

test('syntaxCommand: a .json file is refused', async () => {
  const { root } = await makeProject();
  const r = await syntaxCommand({ path: 'README.md', root, settings: SETTINGS, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /\.js, \.mjs or \.cjs/);
});

test('syntaxCommand: a missing file is refused', async () => {
  const { root } = await makeProject();
  const r = await syntaxCommand({ path: 'nope.js', root, settings: SETTINGS, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /does not exist/);
});

test('syntaxCommand: a path outside the root is refused', async () => {
  const { root } = await makeProject();
  const r = await syntaxCommand({ path: '../x.js', root, settings: SETTINGS, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'refuse');
});

test('syntaxCommand: Node below 26 is refused', async () => {
  const { root } = await makeProject();
  const r = await syntaxCommand({ path: 'src/app.js', root, settings: { ...SETTINGS, nodeMajor: 24 }, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'refuse');
  assert.match(r.reason, /Node 26/);
});

test('syntaxCommand: an empty path is refused', async () => {
  const { root } = await makeProject();
  const r = await syntaxCommand({ path: '', root, settings: SETTINGS, baseEnv: BASE_ENV });

  assert.equal(r.mode, 'refuse');
});

// ------------------------------------------------------- scanForLinks

test('scanForLinks: a clean folder is clean', async () => {
  const { root } = await makeProject();
  const r = await scanForLinks(root);

  assert.deepEqual(r, { clean: true });
});

test('scanForLinks: junctions are found', async () => {
  const { root } = await makeLinks();
  const r = await scanForLinks(root);

  assert.equal(r.clean, false);
  assert.match(r.why, /link or junction/);
});

test('scanForLinks: too many entries means not clean', async () => {
  const { root } = await makeProject();
  const r = await scanForLinks(root, { maxEntries: 1 });

  assert.equal(r.clean, false);
  assert.match(r.why, /entries/);
});

test('scanForLinks: taking too long means not clean', async () => {
  const { root } = await makeProject();
  let t = 0;
  const now = () => (t += 10000);
  const r = await scanForLinks(root, { maxMs: 3000, now });

  assert.equal(r.clean, false);
  assert.match(r.why, /3000 ms/);
});

// ------------------------------------------------------- createGitKeyReader

test('createGitKeyReader: reads the key names from git config', async () => {
  const { root } = await makeProject();
  const calls = [];
  const execFile = async (file, args, opts) => {
    calls.push({ file, args, opts });
    return { stdout: 'core.bare\nuser.name\n\n' };
  };

  const readGitKeys = createGitKeyReader({ gitPath: SETTINGS.gitPath, execFile, baseEnv: BASE_ENV });
  const keys = await readGitKeys(root);

  assert.deepEqual(keys, ['core.bare', 'user.name']);
  assert.equal(calls[0].file, SETTINGS.gitPath);
  assert.deepEqual(calls[0].args, ['config', '--file', win.join(root, '.git', 'config'), '--list', '--name-only']);
  assert.equal(calls[0].opts.env, BASE_ENV);
});

test('createGitKeyReader: a failure throws, which means ask', async () => {
  const { root } = await makeProject();
  const execFile = async () => {
    throw new Error('git config blew up');
  };

  const readGitKeys = createGitKeyReader({ gitPath: SETTINGS.gitPath, execFile, baseEnv: BASE_ENV });

  await assert.rejects(readGitKeys(root), /git config blew up/);
});

test('createGitKeyReader: works with Node\'s callback-style execFile', async () => {
  const { root } = await makeProject();
  const calls = [];
  // Node's own execFile with a callback: execFile(file, args, options, cb)
  // and cb(error, stdout, stderr). It returns a ChildProcess, not a promise.
  const execFile = (file, args, opts, callback) => {
    calls.push({ file, args, opts });
    setImmediate(() => callback(null, 'core.bare\nuser.email\n', ''));
    return { pid: 1 };
  };

  const readGitKeys = createGitKeyReader({ gitPath: SETTINGS.gitPath, execFile, baseEnv: BASE_ENV });
  const keys = await readGitKeys(root);

  assert.deepEqual(keys, ['core.bare', 'user.email']);
  assert.equal(calls[0].file, SETTINGS.gitPath);
  assert.deepEqual(calls[0].args, ['config', '--file', win.join(root, '.git', 'config'), '--list', '--name-only']);
});

test('createGitKeyReader: a callback-style execFile error throws, which means ask', async () => {
  const { root } = await makeProject();
  const execFile = (file, args, opts, callback) => {
    setImmediate(() => callback(new Error('git config blew up'), '', ''));
    return { pid: 1 };
  };

  const readGitKeys = createGitKeyReader({ gitPath: SETTINGS.gitPath, execFile, baseEnv: BASE_ENV });

  await assert.rejects(readGitKeys(root), /git config blew up/);
});

// ------------------------------------------------------- hidden-check fixes

test('a git.exe inside the root asks', async () => {
  const { root } = await makeProject();
  const settings = { ...SETTINGS, gitPath: win.join(root, 'git.exe') };

  const r = await classify('git status', root, { settings });

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /absolute path outside the folder/);
});

test('a node.exe inside the root asks', async () => {
  const { root } = await makeProject();
  const settings = { ...SETTINGS, nodePath: win.join(root, 'node.exe') };

  const test1 = await classify('node --test', root, { settings });
  assert.equal(test1.mode, 'ask');
  assert.match(test1.why, /absolute path outside the folder/);

  const file = await classify('node src/app.js', root, { settings });
  assert.equal(file.mode, 'ask');

  const npm = await classify('npm test', root, { settings });
  assert.equal(npm.mode, 'ask');
});

test('a remote name with dots is allowed', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    readGitKeys: async () => ['core.bare', 'remote.my.dotted.name.url', 'remote.a.b.fetch'],
  });

  assert.equal(r.mode, 'auto');
});

test('scanForLinks: a folder that does not exist is not clean', async () => {
  const base = await tmpDir('la-scan-');
  const missing = win.join(base, 'nope');

  const r = await scanForLinks(missing);

  assert.equal(r.clean, false);
  assert.match(r.why, /could not be scanned/);
});

test('git constructor, git __proto__ and git toString ask', async () => {
  const { root } = await makeProject();

  for (const command of ['git constructor', 'git __proto__', 'git toString']) {
    const r = await classify(command, root);
    assert.equal(r.mode, 'ask', command);
  }
});

test('classifyCommand without scanForLinks uses the real one', async () => {
  const { root } = await makeProject();

  const clean = await classifyCommand({
    command: 'git status',
    root,
    folder: EDIT_FOLDER,
    settings: SETTINGS,
    emptyDir: EMPTY_DIR,
    baseEnv: BASE_ENV,
    readGitKeys: okKeys,
  });
  assert.equal(clean.mode, 'auto');

  const { root: linkedRoot } = await makeLinks();
  const dirty = await classifyCommand({
    command: 'git status',
    root: linkedRoot,
    folder: EDIT_FOLDER,
    settings: SETTINGS,
    emptyDir: EMPTY_DIR,
    baseEnv: BASE_ENV,
    readGitKeys: okKeys,
  });
  assert.equal(dirty.mode, 'ask');
});

test('a scanForLinks that throws means ask', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root, {
    scanForLinks: async () => {
      throw new Error('scan exploded');
    },
  });

  assert.equal(r.mode, 'ask');
  assert.match(r.why, /scan exploded/);
});

// ------------------------------------------------------- hidden characters

test('invisible and right-to-left characters in a command are refused', async () => {
  const { root } = await makeProject();
  const hidden = [
    '\u0000', '\u0007', '\u000b', '\u000c', '\u001f', '\u007f', '\u009f',
    '\u00ad', // soft hyphen
    '\u061c', // Arabic letter mark
    '\u180e', // Mongolian vowel separator
    '\u200b', '\u200d', '\u200e', '\u200f',
    '\u202a', '\u202e',
    '\u2060', '\u2061', '\u2062', '\u2063', '\u2064', // word joiner, invisible operators
    '\u2066', '\u2069',
    '\ufeff',
    '\u{e0000}', '\u{e0021}', '\u{e007f}', // tag characters
  ];
  for (const ch of hidden) {
    const r = await classify(`git sta${ch}tus`, root);
    assert.equal(r.mode, 'refuse', `U+${ch.codePointAt(0).toString(16)}`);
    assert.match(r.reason, /invisible or right-to-left/i);
  }
});

test('a visible command with no hidden characters still runs', async () => {
  const { root } = await makeProject();
  const r = await classify('git status', root);
  assert.equal(r.mode, 'auto');
});

test('a tab inside a command is not a hidden character', async () => {
  const { root } = await makeProject();
  const r = await classify('git \t status', root);
  assert.equal(r.mode, 'auto');
  assert.equal(r.label, 'git status');
});

test('a hidden character refuses a command that would otherwise ask', async () => {
  const { root } = await makeProject();
  // "git commit" is not one of the safe forms, so it would ask the person.
  const base = await classify('git commit -m x', root);
  assert.equal(base.mode, 'ask');
  // A right-to-left override inside it must refuse before the card is shown.
  const hidden = await classify('git commit -m \u202Ex', root);
  assert.equal(hidden.mode, 'refuse');
  assert.match(hidden.reason, /invisible or right-to-left/i);
});

test('a character just past the tag range is not a hidden character', async () => {
  const { root } = await makeProject();
  // U+E0080 is past the tag block, so it is not refused; the command simply
  // stops matching "git status" and asks.
  const r = await classify('git status\u{e0080}', root);
  assert.equal(r.mode, 'ask');
});