import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { makeLinks } from './helpers/links.js';
import { resolveInside, isGitInternal, checkNewFolder, winLower } from '../src/core/paths.js';

const win = path.win32;

async function tmpDir(prefix) {
  return fs.mkdtemp(win.join(os.tmpdir(), prefix));
}

// base/app with src/app.js, base/app-private/x.js, base/outside/x.js
async function makeTree() {
  const base = await tmpDir('la-paths-');
  const root = win.join(base, 'app');
  await fs.mkdir(win.join(root, 'src'), { recursive: true });
  await fs.writeFile(win.join(root, 'src', 'app.js'), 'hello\n');
  await fs.mkdir(win.join(base, 'app-private'), { recursive: true });
  await fs.writeFile(win.join(base, 'app-private', 'x.js'), 'x\n');
  await fs.mkdir(win.join(base, 'outside'), { recursive: true });
  await fs.writeFile(win.join(base, 'outside', 'x.js'), 'x\n');
  const realRoot = await fs.realpath(root);
  return { base, root, realRoot };
}

test('resolveInside: the root itself and dot forms', async () => {
  const { root, realRoot } = await makeTree();

  const dot = await resolveInside(root, '.');
  assert.equal(dot.ok, true);
  assert.equal(dot.absPath, realRoot);
  assert.equal(dot.relPath, '.');

  const dotDot = await resolveInside(root, 'src/..');
  assert.equal(dotDot.ok, true);
  assert.equal(dotDot.relPath, '.');
  assert.equal(dotDot.absPath, realRoot);

  const back = await resolveInside(root, 'src\\..\\');
  assert.equal(back.ok, true);
  assert.equal(back.relPath, '.');

  const there = await resolveInside(root, 'src/../src');
  assert.equal(there.ok, true);
  assert.equal(there.relPath, 'src');

  const deep = await resolveInside(root, './src/./app.js');
  assert.equal(deep.ok, true);
  assert.equal(deep.relPath, 'src/app.js');
});

test('resolveInside: .. that leaves the folder is refused', async () => {
  const { root, base } = await makeTree();

  const one = await resolveInside(root, 'src/..');
  assert.equal(one.ok, true);

  const two = await resolveInside(root, 'src/../../outside');
  assert.equal(two.ok, false);
  assert.match(two.reason, /not inside/);

  const three = await resolveInside(root, '../../outside/x.js');
  assert.equal(three.ok, false);
  assert.match(three.reason, /not inside/);

  const four = await resolveInside(root, '..');
  assert.equal(four.ok, false);
  assert.equal(four.absPath, undefined);
  assert.ok(base.length > 0);
});

test('resolveInside: an absolute path inside and outside the root', async () => {
  const { root, base, realRoot } = await makeTree();

  const inside = await resolveInside(root, win.join(root, 'src', 'app.js'));
  assert.equal(inside.ok, true);
  assert.equal(inside.absPath, win.join(realRoot, 'src', 'app.js'));
  assert.equal(inside.relPath, 'src/app.js');

  const outside = await resolveInside(root, win.join(base, 'outside', 'x.js'));
  assert.equal(outside.ok, false);
  assert.match(outside.reason, /not inside/);

  const otherDriveRoot = await resolveInside(root, win.join(base, 'app'));
  assert.equal(otherDriveRoot.ok, true);
});

test('resolveInside: a sibling with the same beginning is not inside', async () => {
  const { root, base, realRoot } = await makeTree();
  const sibling = win.join(base, 'app-private', 'x.js');

  const result = await resolveInside(root, sibling);
  assert.equal(result.ok, false);
  assert.match(result.reason, /not inside/);

  // The same sibling asked for from its own root is inside.
  const own = await resolveInside(win.join(base, 'app-private'), 'x.js');
  assert.equal(own.ok, true);
  assert.equal(own.absPath, win.join(await fs.realpath(base), 'app-private', 'x.js'));
  assert.equal(own.relPath, 'x.js');
  assert.ok(realRoot.length > 0);
});

test('resolveInside: letter case does not matter', async () => {
  const base = await tmpDir('la-paths-case-');
  const project = win.join(base, 'project');
  await fs.mkdir(win.join(project, 'src'), { recursive: true });
  await fs.writeFile(win.join(project, 'src', 'app.js'), 'hello\n');
  const realBase = await fs.realpath(base);
  const realProject = win.join(realBase, 'project');

  // The same folder written with different letter case.
  const upper = win.join(base, 'PROJECT');
  const result = await resolveInside(upper, win.join(upper, 'SRC', 'APP.JS'));
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.absPath, win.join(realProject, 'src', 'app.js'));
  assert.equal(result.relPath, 'src/app.js');

  // The root itself in different letter case.
  const viaRoot = await resolveInside(upper, 'src/app.js');
  assert.equal(viaRoot.ok, true, viaRoot.reason);
  assert.equal(viaRoot.absPath, win.join(realProject, 'src', 'app.js'));

  const dot = await resolveInside(upper, '.');
  assert.equal(dot.ok, true);
  assert.equal(dot.absPath, realProject);
  assert.equal(dot.relPath, '.');

  // Parts that exist take the real case; parts that do not exist yet
  // keep the case they were asked for.
  const fresh = await resolveInside(project, 'SRC/new.txt');
  assert.equal(fresh.ok, true);
  assert.equal(fresh.relPath, 'src/new.txt');

  const brandNew = await resolveInside(project, 'New/deep.txt');
  assert.equal(brandNew.ok, true);
  assert.equal(brandNew.relPath, 'New/deep.txt');
  assert.equal(brandNew.absPath, win.join(realProject, 'New', 'deep.txt'));
});

test('resolveInside: a file that does not exist yet', async () => {
  const { root, realRoot } = await makeTree();

  const result = await resolveInside(root, 'src/new/deep/file.txt');
  assert.equal(result.ok, true);
  assert.equal(result.relPath, 'src/new/deep/file.txt');
  assert.equal(result.absPath, win.join(realRoot, 'src', 'new', 'deep', 'file.txt'));
});

test('resolveInside: every refused form from the folder rule', async () => {
  const { root } = await makeTree();

  const refused = [
    ['', 'empty'],
    [null, 'not text'],
    [42, 'not text'],
    ['src\0app.js', 'null character'],
    ['//server/share/x.js', 'two slashes'],
    ['\\\\?\\C:\\x.js', 'two slashes'],
    ['src/app.js:1', 'colon'],
    ['src/a:b.txt', 'colon'],
    ['src/./../x:y', 'colon'],
    ['CON', 'device'],
    ['con.txt', 'device'],
    ['src\\NUL.txt', 'device'],
    ['COM1', 'device'],
    ['src\\lpt9.log', 'device'],
    ['src.', 'dot'],
    ['src ', 'space'],
    ['src/a. ', 'dot'],
    ['src/.. ', 'space'],
  ];

  for (const [value, what] of refused) {
    const result = await resolveInside(root, value);
    assert.equal(result.ok, false, `${JSON.stringify(value)} should be refused`);
    assert.equal(typeof result.reason, 'string');
    assert.ok(result.reason.length > 0);
    assert.match(result.reason, new RegExp(what, 'i'), `${JSON.stringify(value)}: ${result.reason}`);
  }
});

test('resolveInside: dots and dots-dots as whole parts are fine', async () => {
  const { root } = await makeTree();
  for (const value of ['.', 'src/..', './src', 'src/../src']) {
    const result = await resolveInside(root, value);
    assert.equal(result.ok, true, `${value}: ${result.reason}`);
  }
});

test('resolveInside: a junction that points outside the root', async (t) => {
  const base = await tmpDir('la-paths-junction-');
  const root = win.join(base, 'app');
  const outside = win.join(base, 'outside');
  await fs.mkdir(root);
  await fs.mkdir(outside);

  // A junction inside the root points at a folder outside the root.
  const link = win.join(root, 'j');
  let made = null;
  let linkError = null;
  for (const [args, label] of [
    [['/J', link, outside], 'junction'],
    [['/D', link, outside], 'symlink'],
  ]) {
    try {
      await fs.symlink(...args);
      made = label;
      break;
    } catch (err) {
      linkError = err;
    }
  }
  if (!made) {
    // The locked test process cannot create links. The dead-link case is
    // still checked below with a plain dangling symlink, which needs no
    // privilege; only the live-link assertions are skipped.
    t.skip(`this process cannot create links: ${linkError && linkError.code}`);
  }

  // The link is followed, so it leads to the outside folder.
  if (made) {
    const direct = await resolveInside(root, 'j');
    assert.equal(direct.ok, false, 'the link itself should be refused');
    assert.match(direct.reason, /not inside/);

    const file = await resolveInside(root, 'j/x.txt');
    assert.equal(file.ok, false, 'a file below the link should be refused');
    assert.match(file.reason, /not inside/);

    const deep = await resolveInside(root, 'j/a/b.txt');
    assert.equal(deep.ok, false, 'a deep path below the link should be refused');
    assert.match(deep.reason, /not inside/);
  }

  // The same link when the outside folder does not exist yet. A file written
  // through it later would land outside the root, so it must be refused now.
  // A dangling symlink needs no privilege, so this part always runs.
  await fs.rm(link, { recursive: true, force: true });
  try {
    await fs.symlink('/D', link, win.join(base, 'jdead'));
  } catch {
    t.skip('this process cannot create links');
    return;
  }

  for (const value of ['jdead', 'jdead/new.txt', 'jdead/a/b.txt']) {
    const result = await resolveInside(root, value);
    assert.equal(result.ok, false, `${value} should be refused`);
    assert.match(result.reason, /not inside/, `${value}: ${result.reason}`);
  }

  // A link that points inside the root is still fine.
  await fs.rm(link, { recursive: true, force: true });
  const inner = win.join(root, 'inner');
  await fs.mkdir(inner);
  await fs.symlink(made === 'junction' ? '/J' : '/D', link, inner);
  const ok = await resolveInside(root, 'j/file.txt');
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.relPath, 'inner/file.txt');
});

test('resolveInside: two slashes of different kinds are refused by their form', async () => {
  const { root } = await makeTree();

  for (const value of ['\\\\server\\share', '//server/share', '/\\server\\share', '\\/server/share']) {
    const result = await resolveInside(root, value);
    assert.equal(result.ok, false, `${JSON.stringify(value)} should be refused`);
    assert.match(result.reason, /two slashes/i, `${JSON.stringify(value)}: ${result.reason}`);
  }
});

test('resolveInside: a root that does not exist', async () => {
  const base = await tmpDir('la-paths-root-');
  const result = await resolveInside(win.join(base, 'nope'), 'src/app.js');
  assert.equal(result.ok, false);
  assert.match(result.reason, /does not exist/);
});

test('isGitInternal', () => {
  assert.equal(isGitInternal('.git'), true);
  assert.equal(isGitInternal('.GIT'), true);
  assert.equal(isGitInternal('src/.git/config'), true);
  assert.equal(isGitInternal('src\\.GIT\\objects'), true);
  assert.equal(isGitInternal('.gitignore'), false);
  assert.equal(isGitInternal('.github/workflows'), false);
  assert.equal(isGitInternal('git'), false);
  assert.equal(isGitInternal('.'), false);
  assert.equal(isGitInternal(undefined), false);
});

test('checkNewFolder: a normal folder', async () => {
  const base = await tmpDir('la-check-');
  const folder = win.join(base, 'project');
  await fs.mkdir(folder);

  const result = await checkNewFolder(folder, [], null);
  assert.equal(result.ok, true);
  assert.equal(result.realPath, await fs.realpath(folder));
});

test('checkNewFolder: a protected folder, its parent and its child', async () => {
  const base = await tmpDir('la-check-prot-');
  const protectedDir = win.join(base, 'appdata', 'local-agent');
  await fs.mkdir(protectedDir, { recursive: true });
  const child = win.join(protectedDir, 'data');
  await fs.mkdir(child);
  const realProtected = await fs.realpath(protectedDir);

  const same = await checkNewFolder(protectedDir, [protectedDir], null);
  assert.equal(same.ok, false);
  assert.match(same.reason, /inside/i);

  const below = await checkNewFolder(child, [protectedDir], null);
  assert.equal(below.ok, false);
  assert.match(below.reason, /inside/i);

  const above = await checkNewFolder(base, [protectedDir], null);
  assert.equal(above.ok, false);
  assert.match(above.reason, /contains/i);

  // A folder that only shares a beginning is fine.
  const sibling = win.join(base, 'appdata', 'local-agent-x');
  await fs.mkdir(sibling);
  const ok = await checkNewFolder(sibling, [protectedDir], null);
  assert.equal(ok.ok, true);
  assert.equal(ok.realPath, await fs.realpath(sibling));
  assert.ok(realProtected.length > 0);
});

test('checkNewFolder: a protected folder that does not exist yet', async () => {
  const base = await tmpDir('la-check-missing-');
  const dataDir = win.join(base, 'data');
  const folder = win.join(base, 'project');
  await fs.mkdir(folder);

  const ok = await checkNewFolder(folder, [dataDir], null);
  assert.equal(ok.ok, true);

  const refused = await checkNewFolder(dataDir, [dataDir], null);
  assert.equal(refused.ok, false);
});

test('checkNewFolder: a drive root', async () => {
  const driveRoot = path.win32.parse(os.tmpdir()).root;
  const result = await checkNewFolder(driveRoot, [], null);
  assert.equal(result.ok, false);
  assert.match(result.reason, /drive root/i);
});

test('checkNewFolder: the home folder', async () => {
  const base = await tmpDir('la-check-home-');
  const home = win.join(base, 'home');
  const folder = win.join(home, 'project');
  await fs.mkdir(folder, { recursive: true });

  const refused = await checkNewFolder(home, [], home);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /home folder/i);

  const ok = await checkNewFolder(folder, [], home);
  assert.equal(ok.ok, true);
});

test('checkNewFolder: refused forms and a missing folder', async () => {
  const base = await tmpDir('la-check-form-');

  const empty = await checkNewFolder('', [], null);
  assert.equal(empty.ok, false);
  assert.match(empty.reason, /empty/i);

  const relative = await checkNewFolder('project', [], null);
  assert.equal(relative.ok, false);
  assert.match(relative.reason, /absolute/i);

  const device = await checkNewFolder('CON', [], null);
  assert.equal(device.ok, false);
  assert.match(device.reason, /device/i);

  const missing = await checkNewFolder(win.join(base, 'nope'), [], null);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /does not exist/);
});

test('checkNewFolder: a file is not a folder', async () => {
  const base = await tmpDir('la-check-file-');
  const file = win.join(base, 'notes.txt');
  await fs.writeFile(file, 'hello\n');

  const result = await checkNewFolder(file, [], null);
  assert.equal(result.ok, false);
  assert.match(result.reason, /not a folder/i);
});

// The links of helpers/links.js:
//   jin   -> root\inner, a folder inside the root
//   jgit  -> root\.git, the .git folder
//   jout  -> a folder outside the root that exists and contains secret.txt
//   jdead -> a folder outside the root that does not exist
const { links: FIXTURE_LINKS, root: FIXTURE_ROOT } = await makeLinks();

test('resolveInside: a junction whose target does not exist is refused', async () => {
  // jdead points to a folder outside the root that does not exist. A file
  // written through it later would land outside the root, so the link itself
  // is read with lstat and readlink, which work on a missing target.
  for (const value of ['jdead', 'jdead/new.txt', 'jdead/a/b.txt']) {
    const result = await resolveInside(FIXTURE_ROOT, value);
    assert.equal(result.ok, false, `${value} should be refused`);
    assert.match(result.reason, /not inside/, `${value}: ${result.reason}`);
  }
});

test('resolveInside: a junction to an outside folder that exists is refused', async () => {
  const out = await resolveInside(FIXTURE_ROOT, 'jout');
  assert.equal(out.ok, false);
  assert.match(out.reason, /not inside/);

  const file = await resolveInside(FIXTURE_ROOT, 'jout/secret.txt');
  assert.equal(file.ok, false);
  assert.match(file.reason, /not inside/);
});

test('resolveInside: a junction to a folder inside the root', async () => {
  const realRoot = await fs.realpath(FIXTURE_ROOT);

  const jin = await resolveInside(FIXTURE_ROOT, 'jin');
  assert.equal(jin.ok, true, jin.reason);
  assert.equal(jin.relPath, 'inner');
  assert.equal(jin.absPath, win.join(realRoot, 'inner'));

  const file = await resolveInside(FIXTURE_ROOT, 'jin/file.txt');
  assert.equal(file.ok, true, file.reason);
  assert.equal(file.relPath, 'inner/file.txt');
  assert.equal(file.absPath, win.join(realRoot, 'inner', 'file.txt'));
});

test('resolveInside: a junction to the .git folder', async () => {
  const jgit = await resolveInside(FIXTURE_ROOT, 'jgit');
  assert.equal(jgit.ok, true, jgit.reason);
  assert.equal(jgit.relPath, '.git');
  assert.equal(isGitInternal(jgit.relPath), true);

  const config = await resolveInside(FIXTURE_ROOT, 'jgit/config');
  assert.equal(config.ok, true, config.reason);
  assert.equal(config.relPath, '.git/config');
  assert.equal(isGitInternal(config.relPath), true);
});

test('resolveInside: a link in a subfolder of the root', async () => {
  // The links folder itself is the root here, so the links sit one folder down.
  const dead = await resolveInside(FIXTURE_LINKS, 'root/jdead');
  assert.equal(dead.ok, false);
  assert.match(dead.reason, /not inside/);

  const deep = await resolveInside(FIXTURE_LINKS, 'root/jdead/new.txt');
  assert.equal(deep.ok, false);
  assert.match(deep.reason, /not inside/);

  const ok = await resolveInside(FIXTURE_LINKS, 'root/jin/file.txt');
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.relPath, 'root/inner/file.txt');
});

test('resolveInside: a junction whose target passes through another junction', async () => {
  // jmid -> root\jout\sub and jout -> a folder outside the root. "sub" does
  // not exist out there yet, so the target only resolves when jout is
  // followed too. jmid2 -> root\jdead\sub does the same through jdead.
  for (const value of ['jmid', 'jmid/x.txt', 'jmid/a/b.txt', 'jmid2', 'jmid2/x.txt']) {
    const result = await resolveInside(FIXTURE_ROOT, value);
    assert.equal(result.ok, false, `${value} should be refused`);
    assert.match(result.reason, /not inside|loop|too many links/, `${value}: ${result.reason}`);
  }
});

test('resolveInside: junctions that form a loop', async () => {
  // loopa -> loopb -> loopa. The walk follows each link with readlink, so a
  // loop is seen by the links already followed, not by a failed lookup.
  for (const value of ['loopa', 'loopa/x.txt', 'loopb', 'loopb/a/b.txt']) {
    const result = await resolveInside(FIXTURE_ROOT, value);
    assert.equal(result.ok, false, `${value} should be refused`);
    assert.match(result.reason, /loop|too many links/, `${value}: ${result.reason}`);
  }
});

test('resolveInside: a long chain of junctions is refused', async () => {
  // c40 -> c39 -> ... -> c0 -> a folder outside the root that does not exist.
  // The locked process cannot create links, so the file system is faked: the
  // same module object paths.js imports, with lstat, readlink and realpath
  // answered from a map.
  const fsMod = (await import('node:fs/promises')).default;
  const root = 'D:\\proj';
  const entries = new Map();
  entries.set(root.toLowerCase(), { dir: true });
  entries.set(win.join(root, 'c0').toLowerCase(), { junction: 'D:\\outside' });
  for (let i = 1; i <= 40; i++) {
    entries.set(win.join(root, `c${i}`).toLowerCase(), { junction: win.join(root, `c${i - 1}`) });
  }
  const notFound = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const realLstat = fsMod.lstat;
  const realReadlink = fsMod.readlink;
  const realRealpath = fsMod.realpath;
  fsMod.lstat = async (p) => {
    const entry = entries.get(String(p).toLowerCase());
    if (entry === undefined) throw notFound();
    return { isSymbolicLink: () => entry.junction !== undefined };
  };
  fsMod.readlink = async (p) => {
    const entry = entries.get(String(p).toLowerCase());
    if (entry === undefined || entry.junction === undefined) throw notFound();
    return entry.junction;
  };
  fsMod.realpath = async (p) => String(p);
  try {
    const result = await resolveInside(root, 'c40/x.txt');
    assert.equal(result.ok, false);
    assert.match(result.reason, /not inside|loop|too many links/, result.reason);
  } finally {
    fsMod.lstat = realLstat;
    fsMod.readlink = realReadlink;
    fsMod.realpath = realRealpath;
  }
});

// The root is trusted only where it was pinned. If the folder is later
// replaced by a junction, every tool would follow the junction wherever it
// points, so the root must still resolve to itself.
test('resolveInside: a root replaced by a link is refused', async () => {
  const fsMod = (await import('node:fs/promises')).default;
  const root = 'D:\\proj';
  const realRealpath = fsMod.realpath;
  // The folder was pinned at D:\proj; it is now a junction to D:\elsewhere.
  fsMod.realpath = async (p) => (String(p).toLowerCase() === root.toLowerCase() ? 'D:\\elsewhere' : String(p));
  try {
    const result = await resolveInside(root, 'src/app.js');
    assert.equal(result.ok, false);
    assert.match(result.reason, /moved|replaced by a link/i, result.reason);
  } finally {
    fsMod.realpath = realRealpath;
  }
});

// A junction with a deny entry: readlink fails with EPERM while Windows still
// follows the junction, so a file created through it could land outside the
// folder. A link that cannot be read must be refused, not trusted.
test('resolveInside: a link that cannot be read is refused', async () => {
  const fsMod = (await import('node:fs/promises')).default;
  const root = 'D:\\proj';
  const entries = new Map();
  entries.set(root.toLowerCase(), { dir: true });
  entries.set(win.join(root, 'j').toLowerCase(), { link: true });
  entries.set(win.join(root, 'j', 'new.txt').toLowerCase(), { file: true });
  const notFound = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const denied = () => Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  const realLstat = fsMod.lstat;
  const realReadlink = fsMod.readlink;
  const realRealpath = fsMod.realpath;
  fsMod.lstat = async (p) => {
    const entry = entries.get(String(p).toLowerCase());
    if (entry === undefined) throw notFound();
    return {
      isSymbolicLink: () => entry.link === true,
      isDirectory: () => entry.dir === true,
      isFile: () => entry.file === true,
    };
  };
  fsMod.readlink = async (p) => {
    const entry = entries.get(String(p).toLowerCase());
    if (entry === undefined || entry.target === undefined) throw denied();
    return entry.target;
  };
  fsMod.realpath = async (p) => String(p);
  try {
    const result = await resolveInside(root, 'j/new.txt');
    assert.equal(result.ok, false);
    assert.match(result.reason, /could not be read|link/i, result.reason);
  } finally {
    fsMod.lstat = realLstat;
    fsMod.readlink = realReadlink;
    fsMod.realpath = realRealpath;
  }
});

// JavaScript's toLowerCase folds the Kelvin sign (U+212A) to "k", but NTFS
// does not, so "...\worK" is a different folder from "...\work". The real
// locations must be compared the way Windows does.
test('resolveInside: a folder whose name folds differently than in NTFS', async () => {
  const base = await tmpDir('la-paths-kelvin-');
  const root = win.join(base, 'work');
  await fs.mkdir(root);
  const kelvin = win.join(base, 'wor\u212A');
  await fs.mkdir(kelvin);
  await fs.writeFile(win.join(kelvin, 'secret.txt'), 'secret\n');

  const result = await resolveInside(root, win.join(kelvin, 'secret.txt'));
  assert.equal(result.ok, false, 'the Kelvin folder is not the work folder');
  assert.match(result.reason, /not inside/);

  // The two signs are letters Windows does not fold.
  assert.equal(winLower('\u212A'), '\u212A');
  assert.equal(winLower('\u2126'), '\u2126');
  // The fold is the form Windows compares: simple uppercase mappings.
  assert.equal(winLower('WORK'), 'WORK');
  assert.equal(winLower('work'), 'WORK');
});

// JavaScript's toLowerCase also folds the Angstrom sign (U+212B) to "å" and
// the capital sharp s (U+1E9E) to "ß", but NTFS does not fold either, so
// "Åsa" and "åsa", and "maẞe" and "maße", are different folder names.
test('winLower: the Angstrom sign and the capital sharp s do not fold', () => {
  assert.equal(winLower('\u212B'), '\u212B');
  assert.equal(winLower('\u00E5'), '\u00C5');
  assert.notEqual(winLower('\u212B'), winLower('\u00E5'));

  assert.equal(winLower('\u1E9E'), '\u1E9E');
  assert.equal(winLower('\u00DF'), '\u00DF');
  assert.notEqual(winLower('\u1E9E'), winLower('\u00DF'));

  // Full mappings Windows does not expand stay as they are.
  assert.equal(winLower('\uFB01'), '\uFB01');
  assert.equal(winLower('fi'), 'FI');
  assert.notEqual(winLower('\uFB01'), winLower('fi'));

  // The Ohm sign and the Greek small omega fold apart too.
  assert.equal(winLower('\u2126'), '\u2126');
  assert.equal(winLower('\u03C9'), '\u03A9');
  assert.notEqual(winLower('\u2126'), winLower('\u03C9'));
});

test('resolveInside: the Angstrom sign and the capital sharp s are different folders', async () => {
  const base = await tmpDir('la-paths-fold-');

  // The Angstrom pair: root "åsa", sibling "Åsa" with a secret file.
  const asa = win.join(base, '\u00E5sa');
  const angstrom = win.join(base, '\u212Bsa');
  await fs.mkdir(asa);
  await fs.mkdir(angstrom);
  await fs.writeFile(win.join(angstrom, 'secret.txt'), 'secret\n');

  const a = await resolveInside(asa, win.join(angstrom, 'secret.txt'));
  assert.equal(a.ok, false, 'the Angstrom folder is not the åsa folder');
  assert.match(a.reason, /not inside/);

  // The sharp-s pair: root "maße", sibling "maẞe".
  const sse = win.join(base, 'ma\u00DFe');
  const sharp = win.join(base, 'ma\u1E9Ee');
  await fs.mkdir(sse);
  await fs.mkdir(sharp);
  await fs.writeFile(win.join(sharp, 'secret.txt'), 'secret\n');

  const b = await resolveInside(sse, win.join(sharp, 'secret.txt'));
  assert.equal(b.ok, false, 'the sharp-s folder is not the maße folder');
  assert.match(b.reason, /not inside/);

  // A plain sibling is still refused, and a folder inside the root still works.
  const plain = win.join(base, 'plain');
  await fs.mkdir(plain);
  const c = await resolveInside(asa, win.join(plain, 'x.txt'));
  assert.equal(c.ok, false);
  assert.match(c.reason, /not inside/);

  await fs.writeFile(win.join(asa, 'inside.txt'), 'x\n');
  const d = await resolveInside(asa, 'inside.txt');
  assert.equal(d.ok, true, d.reason);
});

// ------------------------------------------------- NTFS keeps names apart

// NTFS keeps apart names that JavaScript's simple uppercase folding makes
// equal: the long s (ſ), the dotless i (ı) and the micro sign (µ) fold in
// JavaScript but not in NTFS. A name that only matches after a fold Windows
// does not do must count as outside.
test('winLower: the long s, the dotless i and the micro sign do not fold', () => {
  // The long s stays; the plain s folds.
  assert.equal(winLower('\u017F'), '\u017F');
  assert.equal(winLower('s'), 'S');
  assert.notEqual(winLower('\u017F1a'), winLower('s1a'));

  // The dotless i stays; the plain i folds.
  assert.equal(winLower('\u0131'), '\u0131');
  assert.equal(winLower('i'), 'I');
  assert.notEqual(winLower('\u01311a'), winLower('i1a'));

  // The micro sign stays; the Greek small mu folds.
  assert.equal(winLower('\u00B5'), '\u00B5');
  assert.equal(winLower('\u03BC'), '\u039C');
  assert.notEqual(winLower('\u00B51a'), winLower('\u03BC1a'));

  // The fold Windows does still happens.
  assert.equal(winLower('work'), 'WORK');
  assert.equal(winLower('\u03B1'), '\u0391'); // alpha folds
  assert.equal(winLower('\u03A3'), '\u03A3'); // capital sigma stays
  assert.equal(winLower('\u03C2'), '\u03C2'); // final sigma stays
});

test('resolveInside: folders NTFS keeps apart are not the same folder', async () => {
  const base = await tmpDir('la-paths-ntfs-');
  const pairs = [
    ['s1a', '\u017F1a'], // s vs long s
    ['i1a', '\u01311a'], // i vs dotless i
    ['\u03BC1a', '\u00B51a'], // Greek mu vs micro sign
  ];
  for (const [left, right] of pairs) {
    const root = win.join(base, left);
    await fs.mkdir(root);
    const sibling = win.join(base, right);
    await fs.mkdir(sibling);
    await fs.writeFile(win.join(sibling, 'secret.txt'), 'secret\n');

    const result = await resolveInside(root, win.join(sibling, 'secret.txt'));
    assert.equal(result.ok, false, `${left} and ${right} are different folders`);
    assert.match(result.reason, /not inside/);

    // A file inside the root is still found.
    await fs.writeFile(win.join(root, 'inside.txt'), 'x\n');
    const ok = await resolveInside(root, 'inside.txt');
    assert.equal(ok.ok, true, ok.reason);
  }
});

// ------------------------------------------------- letters NTFS keeps apart

// NTFS's case table has no entry for some letters JavaScript case-maps
// together, so the disk keeps the two names apart even though a simple
// uppercase fold would join them: U+019B and U+A7DC, U+023F and U+2C7E, the
// Cherokee pairs and the rest. Both letters of each apart pair are listed in
// paths.js and never fold. The Greek letters with a written iota, whose
// uppercase JavaScript expands to two characters, are the same folder on the
// disk and must still fold.
test('winLower: letters NTFS keeps apart stay apart, letters it folds still fold', () => {
  // Pairs the disk keeps apart: neither letter folds, so they stay different.
  const apart = [
    ['\u019B', '\uA7DC'],
    ['\u023F', '\u2C7E'],
    ['\u0240', '\u2C7F'],
    ['\u0252', '\u2C70'],
    ['\u025C', '\uA7AB'],
    ['\u0261', '\uA7AC'],
    ['\u0264', '\uA7CB'],
    ['\u0265', '\uA78D'],
    ['\u0524', '\u0525'],
    ['\u13A1', '\uAB81'],
    ['\u1C90', '\uA7C1'],
    ['\u2C2F', '\u2C5F'],
    ['\uA790', '\uA791'],
    ['\uA7F5', '\uA7F6'],
  ];
  for (const [x, y] of apart) {
    assert.notEqual(winLower(x), winLower(y),
      `${x.codePointAt(0).toString(16)} and ${y.codePointAt(0).toString(16)} are different folders`);
  }

  // Pairs the disk treats as the same folder still fold.
  assert.equal(winLower('a'), winLower('A'));
  assert.equal(winLower('\u03B1'), winLower('\u0391')); // alpha folds
  // The Greek letters with a written iota fold to the lowercase form.
  assert.equal(winLower('\u1F80'), winLower('\u1F88'));
  assert.equal(winLower('\u1FB3'), winLower('\u1FBC'));
  assert.equal(winLower('\u1FC3'), winLower('\u1FCC'));
  assert.equal(winLower('\u1FF3'), winLower('\u1FFC'));
});

test('resolveInside: a sibling written with a letter NTFS keeps apart is outside', async () => {
  const base = await tmpDir('la-paths-apart-');
  // Pairs the disk keeps apart: root "r<x>q", sibling "r<y>q" with a secret.
  const pairs = [
    ['\u019B', '\uA7DC'],
    ['\u023F', '\u2C7E'],
    ['\u0252', '\u2C70'],
    ['\u13A1', '\uAB81'],
    ['\uA790', '\uA791'],
  ];
  for (const [x, y] of pairs) {
    const root = win.join(base, `r${x}q`);
    await fs.mkdir(root);
    const sibling = win.join(base, `r${y}q`);
    await fs.mkdir(sibling);
    await fs.writeFile(win.join(sibling, 'secret.txt'), 'secret\n');

    const result = await resolveInside(root, win.join(sibling, 'secret.txt'));
    assert.equal(result.ok, false,
      `r${x}q and r${y}q are different folders`);
    assert.match(result.reason, /not inside/);

    // A file inside the root is still found.
    await fs.writeFile(win.join(root, 'inside.txt'), 'x\n');
    const ok = await resolveInside(root, 'inside.txt');
    assert.equal(ok.ok, true, ok.reason);
  }
});

test('resolveInside: a sibling written with a letter NTFS folds is the same folder', async () => {
  const base = await tmpDir('la-paths-same-');
  // Pairs the disk treats as the same folder: the root "r<x>q" and the path
  // "r<y>q" name one folder, so the secret is inside.
  const pairs = [
    ['\u1F80', '\u1F88'],
    ['\u1FB3', '\u1FBC'],
  ];
  for (const [x, y] of pairs) {
    const dir = win.join(base, `d${x.codePointAt(0).toString(16)}`);
    await fs.mkdir(dir);
    const root = win.join(dir, `r${x}q`);
    await fs.mkdir(root);
    await fs.writeFile(win.join(root, 'secret.txt'), 'secret\n');

    const result = await resolveInside(root, win.join(dir, `r${y}q`, 'secret.txt'));
    assert.equal(result.ok, true,
      `r${x}q and r${y}q are the same folder: ${result.reason}`);
  }
});