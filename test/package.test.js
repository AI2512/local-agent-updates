// package.test.js — the package build: which files go into the package, the
// swap, the in-use stop and the failed build. Everything runs on small fake
// folders under the temporary directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPackage, defaultIsRunning, FOLDER_NAME, EXE_NAME, OLD_EXE_NAME, APP_PACKAGE_KEYS } from '../scripts/package.mjs';

const PROJECT = fileURLToPath(new URL('../', import.meta.url));

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

// A fake project and a fake electron dist, both under one temporary folder.
async function makeFake(dir) {
  await write(path.join(dir, 'package.json'), JSON.stringify({
    name: 'local-agent',
    version: '0.1.0',
    private: true,
    type: 'module',
    main: 'src/main/main.js',
    scripts: { start: 'electron .', test: 'node --test' },
    devDependencies: { electron: '45.6.1' },
  }));
  await write(path.join(dir, 'src', 'main', 'main.js'), '// main\n');
  await write(path.join(dir, 'src', 'ui', 'index.html'), '<html></html>\n');
  await write(path.join(dir, 'config', 'settings.json'), '{}\n');
  await write(path.join(dir, 'test', 'x.test.js'), '// a test\n');
  await write(path.join(dir, 'scripts', 'package.mjs'), '// the script\n');
  await write(path.join(dir, 'README.md'), '# readme\n');
  await write(path.join(dir, 'node_modules', 'electron', 'dist', 'electron.exe'), 'EXE');
  await write(path.join(dir, 'node_modules', 'electron', 'dist', 'LICENSE'), 'MIT');
  await write(path.join(dir, 'node_modules', 'electron', 'dist', 'resources', 'default_app.asar'), 'ASAR');
  await write(path.join(dir, 'node_modules', 'electron', 'dist', 'resources', 'electron.asar'), 'ELECTRON');
  return {
    projectDir: dir,
    distDir: path.join(dir, 'dist'),
    electronDir: path.join(dir, 'node_modules', 'electron', 'dist'),
  };
}

async function newDirs(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'package-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return makeFake(dir);
}

test('the package holds the runtime, the renamed exe and the app', async (t) => {
  const dirs = await newDirs(t);
  const result = await buildPackage(dirs);
  assert.equal(result.ok, true);
  assert.equal(result.exePath, path.join(dirs.distDir, FOLDER_NAME, EXE_NAME));

  const build = path.join(dirs.distDir, FOLDER_NAME);
  assert.equal(await fs.readFile(path.join(build, EXE_NAME), 'utf8'), 'EXE', 'the exe is renamed');
  await assert.rejects(fs.stat(path.join(build, 'electron.exe')), 'electron.exe is gone');
  assert.equal(await fs.readFile(path.join(build, 'resources', 'electron.asar'), 'utf8'), 'ELECTRON');
  await assert.rejects(fs.stat(path.join(build, 'resources', 'default_app.asar')), 'the default app is gone');
  assert.equal(await fs.readFile(path.join(build, 'LICENSE'), 'utf8'), 'MIT');

  const appPkg = JSON.parse(await fs.readFile(path.join(build, 'resources', 'app', 'package.json'), 'utf8'));
  assert.deepEqual(appPkg, {
    name: 'local-agent', version: '0.1.0', type: 'module', main: 'src/main/main.js',
  });
  assert.deepEqual(APP_PACKAGE_KEYS, ['name', 'version', 'type', 'main']);

  assert.equal(await fs.readFile(path.join(build, 'resources', 'app', 'src', 'main', 'main.js'), 'utf8'), '// main\n');
  assert.equal(await fs.readFile(path.join(build, 'resources', 'app', 'src', 'ui', 'index.html'), 'utf8'), '<html></html>\n');
  assert.equal(await fs.readFile(path.join(build, 'resources', 'app', 'config', 'settings.json'), 'utf8'), '{}\n');

  const root = await fs.readdir(build);
  assert.deepEqual(root.sort(), ['LICENSE', EXE_NAME, 'resources'], 'nothing else at the build root');
  const appRoot = await fs.readdir(path.join(build, 'resources', 'app'));
  assert.deepEqual(appRoot.sort(), ['config', 'package.json', 'src'], 'the app holds only its own files');
});

test('running it again replaces the old build completely', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  const result = await buildPackage(dirs);
  assert.equal(result.ok, true);
  await assert.rejects(fs.stat(path.join(build, 'marker.txt')), 'the marker is gone');
  assert.equal(await fs.readFile(path.join(build, EXE_NAME), 'utf8'), 'EXE');

  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME], 'no staging or old folder is left behind');
});

test('an app that still runs under its old name stops the build too', async (t) => {
  const dirs = await newDirs(t);
  const old = path.join(dirs.distDir, FOLDER_NAME, OLD_EXE_NAME);
  await write(old, 'running');
  assert.equal((await buildPackage({ ...dirs, isRunning: (file) => file === old })).ok, false);
  assert.equal(await fs.readFile(old, 'utf8'), 'running');
  assert.equal((await buildPackage({ ...dirs, isRunning: () => false })).ok, true);
  assert.deepEqual((await fs.readdir(path.join(dirs.distDir, FOLDER_NAME))).includes(OLD_EXE_NAME), false, 'the old program file goes with the old build');
});

test('the in-use stop changes nothing', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  const result = await buildPackage({ ...dirs, isRunning: () => true });
  assert.deepEqual(result, { ok: false, reason: 'Close Nekuro first, then run this again.' });
  assert.equal(await fs.readFile(path.join(build, 'marker.txt'), 'utf8'), 'from the old build');
  assert.equal(await fs.readFile(path.join(build, EXE_NAME), 'utf8'), 'EXE');

  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME], 'nothing was staged');
});

test('isRunning is only asked when an old build exists', async (t) => {
  const dirs = await newDirs(t);
  let asked = 0;
  const result = await buildPackage({ ...dirs, isRunning: () => { asked++; return true; } });
  assert.equal(result.ok, true);
  assert.equal(asked, 0);
});

test('a damaged old build is replaced without the in-use check', async (t) => {
  const dirs = await newDirs(t);
  await write(path.join(dirs.distDir, FOLDER_NAME, 'leftover.txt'), 'a build without its exe');
  let asked = 0;
  const result = await buildPackage({ ...dirs, isRunning: () => { asked++; return true; } });
  assert.equal(result.ok, true);
  assert.equal(asked, 0, 'no exe means nothing can be running');
  await assert.rejects(fs.stat(path.join(dirs.distDir, FOLDER_NAME, 'leftover.txt')), 'the old build is gone');
  assert.equal(await fs.readFile(path.join(dirs.distDir, FOLDER_NAME, EXE_NAME), 'utf8'), 'EXE');
});

test('stale staging and old folders do not survive a build', async (t) => {
  const dirs = await newDirs(t);
  await write(path.join(dirs.distDir, `.${FOLDER_NAME}.building`, 'junk.txt'), 'from a crashed run');
  await write(path.join(dirs.distDir, `.${FOLDER_NAME}.old`, 'junk.txt'), 'from a crashed run');
  const result = await buildPackage(dirs);
  assert.equal(result.ok, true);
  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME]);
});

test('defaultIsRunning only reports a locked exe', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inuse-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, EXE_NAME);
  await fs.writeFile(file, 'EXE');
  assert.equal(await defaultIsRunning(file), false, 'a normal file is not running');
  assert.equal(await defaultIsRunning(path.join(dir, 'gone.exe')), false, 'a missing file is not running');
});

test('a failed build leaves the old build working', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  await assert.rejects(
    buildPackage({ ...dirs, electronDir: path.join(dirs.projectDir, 'no-such-dist') }),
    /ENOENT/,
  );
  assert.equal(await fs.readFile(path.join(build, 'marker.txt'), 'utf8'), 'from the old build');
  assert.equal(await fs.readFile(path.join(build, EXE_NAME), 'utf8'), 'EXE');

  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME], 'the staging folder was cleaned up');
});

test('a swap that fails after the old build moved aside puts it back', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  // The rename that moves the staging folder over the target fails, as if an
  // antivirus held a file in the new folder. The old build already sits in
  // the old folder and must be put back.
  const target = path.join(dirs.distDir, FOLDER_NAME);
  let failed = false;
  const rename = async (from, to) => {
    if (!failed && to === target) {
      failed = true;
      throw Object.assign(new Error('EPERM: file is held by another process'), { code: 'EPERM' });
    }
    return fs.rename(from, to);
  };

  await assert.rejects(buildPackage({ ...dirs, rename }), /EPERM/);

  assert.equal(await fs.readFile(path.join(build, 'marker.txt'), 'utf8'), 'from the old build');
  assert.equal(await fs.readFile(path.join(build, EXE_NAME), 'utf8'), 'EXE');

  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME], 'no staging or old folder is left behind');
});

test('a swap that fails on the first step leaves no staging folder', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  // The rename that moves the old build aside fails, so the target is never
  // touched; the staging folder must still be cleaned up.
  const target = path.join(dirs.distDir, FOLDER_NAME);
  const rename = async (from, to) => {
    if (from === target) {
      throw Object.assign(new Error('EPERM: directory is not empty'), { code: 'EPERM' });
    }
    return fs.rename(from, to);
  };

  await assert.rejects(buildPackage({ ...dirs, rename }), /EPERM/);

  assert.equal(await fs.readFile(path.join(build, 'marker.txt'), 'utf8'), 'from the old build');
  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [FOLDER_NAME], 'the staging folder was cleaned up');
});

test('a swap whose restore also fails reports the swap error and cleans up', async (t) => {
  const dirs = await newDirs(t);
  await buildPackage(dirs);
  const build = path.join(dirs.distDir, FOLDER_NAME);
  await write(path.join(build, 'marker.txt'), 'from the old build');

  // Every rename onto the target fails: the staging folder cannot take its
  // name and the old build cannot be put back. The swap error is still the
  // one reported, the staging folder is gone, and the old build stays in the
  // old folder rather than being deleted.
  const target = path.join(dirs.distDir, FOLDER_NAME);
  const rename = async (from, to) => {
    if (to === target) {
      throw Object.assign(new Error('EPERM: file is held by another process'), { code: 'EPERM' });
    }
    return fs.rename(from, to);
  };

  await assert.rejects(buildPackage({ ...dirs, rename }), /EPERM/);

  const dist = (await fs.readdir(dirs.distDir)).sort();
  assert.deepEqual(dist, [`.${FOLDER_NAME}.old`], 'no staging folder, the old build was not deleted');
  assert.equal(
    await fs.readFile(path.join(dirs.distDir, `.${FOLDER_NAME}.old`, 'marker.txt'), 'utf8'),
    'from the old build',
  );
});

test('the project is wired for packaging', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(PROJECT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'local-agent');
  assert.equal(pkg.main, 'src/boot.js');
  assert.deepEqual(pkg.devDependencies, { electron: '45.6.1' }, 'the scripts changed nothing else');

  assert.equal(pkg.scripts.package, 'node scripts/package.mjs');
  assert.equal(pkg.scripts.register, 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/register.ps1');
  assert.equal(
    pkg.scripts.unregister,
    'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/register.ps1 -Remove',
  );

  const ps1 = await fs.readFile(path.join(PROJECT, 'scripts', 'register.ps1'), 'utf8');
  assert.match(ps1, /WScript\.Shell/);
  assert.match(ps1, /Build the app first: npm run package/);
  assert.match(ps1, /exit 1/);
  assert.match(ps1, /'Nekuro\.lnk'/);
  assert.match(ps1, /\[string\]\$StartMenu = "\$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs"/);
  assert.match(ps1, /\[switch\]\$Remove/);
  assert.match(ps1, /\$lnk\.TargetPath = \$exe/);
  assert.match(ps1, /\$lnk\.WorkingDirectory = \$programDir/);
  assert.match(ps1, /\$lnk\.IconLocation = "\$icon,0"/);
  assert.match(ps1, /A coding agent that works only in folders you allow/);

  const cmd = await fs.readFile(path.join(PROJECT, 'Add to Start menu.cmd'), 'utf8');
  assert.match(cmd, /if not exist "dist\\Local Agent\\Nekuro\.exe"/);
  assert.match(cmd, /node scripts\\package\.mjs/);
  assert.match(cmd, /register\.ps1/);
  assert.match(cmd, /Nekuro is in the Start menu\. Search for Nekuro\./);
  assert.match(cmd, /pause/);

  const main = await fs.readFile(path.join(PROJECT, 'src', 'main', 'main.js'), 'utf8');
  assert.match(main, /icon: path\.join\(here, '\.\.', 'ui', 'assets', 'app\.ico'\)/);
  assert.match(main, /app\.requestSingleInstanceLock\(\)/);
  assert.match(main, /'second-instance'/);

  const readme = await fs.readFile(path.join(PROJECT, 'README.md'), 'utf8');
  assert.match(readme, /## Install/);
  assert.match(readme, /Add to Start menu\.cmd/);
});