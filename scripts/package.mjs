// package.mjs — builds dist\Local Agent\, the ready program.
//
// npm run package copies node_modules\electron\dist, renames electron.exe to
// "Nekuro.exe", removes resources\default_app.asar and puts the app in
// resources\app\: a package.json with only name, version, type and main,
// plus src\ and config\. Nothing else — no test, node_modules, dist, scripts
// or documents.
//
// The build goes into a fresh folder inside dist first and is swapped into
// place at the end, so a failed run leaves the old build working. If the old
// build is in use (the app is open), nothing changes and the message says to
// close it first. The icon is written first if it is missing, so the packaged
// app always has one.
//
// buildPackage() takes every path as a parameter, so the tests run it on
// small folders under the temporary directory.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIconFile } from './make-icon.mjs';

export const EXE_NAME = 'Nekuro.exe';
// The app was called Local Agent up to version 1.0.0. The folder keeps that name: the
// browser extension and shortcuts of this PC point into it.
export const FOLDER_NAME = 'Local Agent';
export const OLD_EXE_NAME = 'Local Agent.exe';
export const APP_PACKAGE_KEYS = ['name', 'version', 'type', 'main'];

const BUILDING = `.${FOLDER_NAME}.building`;
const OLD = `.${FOLDER_NAME}.old`;

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

// A running program is locked against writing: opening it with "r+" fails.
// Windows reports that as EBUSY, EPERM or EACCES depending on the share mode.
export async function defaultIsRunning(exePath) {
  try {
    const handle = await fs.open(exePath, 'r+');
    await handle.close();
    return false;
  } catch (err) {
    return err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
  }
}

// A recursive copy of one folder. fs.cp is not used: the build must work
// with the plain calls the rest of the app uses.
async function copyTree(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else if (entry.isFile()) await fs.copyFile(from, to);
    // Anything else (a link, a socket) is not in an Electron dist.
  }
}

async function copyElectron(electronDir, dest) {
  await copyTree(electronDir, dest);
  await fs.rename(path.join(dest, 'electron.exe'), path.join(dest, EXE_NAME));
  await fs.rm(path.join(dest, 'resources', 'default_app.asar'), { force: true });
}

async function copyApp(projectDir, dest) {
  await fs.mkdir(dest, { recursive: true });
  const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
  const slim = {};
  for (const key of APP_PACKAGE_KEYS) {
    if (pkg[key] !== undefined) slim[key] = pkg[key];
  }
  await fs.writeFile(path.join(dest, 'package.json'), `${JSON.stringify(slim, null, 2)}\n`);
  await copyTree(path.join(projectDir, 'src'), path.join(dest, 'src'));
  await copyTree(path.join(projectDir, 'config'), path.join(dest, 'config'));
  // The page reader of the web tools lives in extension\ (shared with the browser extension).
  // The phone app, when it has been built (scripts/build-apk.mjs), so Settings can send it to the phone.
  const apk = path.join(projectDir, 'dist', 'Nekuro.apk');
  if (await fs.stat(apk).then((st) => st.isFile(), () => false)) {
    await fs.mkdir(path.join(dest, 'src', 'phone'), { recursive: true });
    await fs.copyFile(apk, path.join(dest, 'src', 'phone', 'Nekuro.apk'));
  }
  const extensionDir = path.join(projectDir, 'extension');
  if (await fs.stat(extensionDir).then((st) => st.isDirectory(), () => false)) {
    await copyTree(extensionDir, path.join(dest, 'extension'));
  }
}

// buildPackage({ projectDir, distDir, electronDir, isRunning, rename, log })
// -> { ok: true, exePath } or { ok: false, reason } when the old build is in
// use. A broken source (a missing electron dist, a damaged package.json)
// throws: the staging folder is cleaned up and the old build is untouched.
// rename is injectable so the tests can make the swap fail.
export async function buildPackage({
  projectDir,
  distDir,
  electronDir,
  isRunning = defaultIsRunning,
  rename = fs.rename,
  log = () => {},
}) {
  const target = path.join(distDir, FOLDER_NAME);
  const exePath = path.join(target, EXE_NAME);

  for (const name of [EXE_NAME, OLD_EXE_NAME]) {
    const there = path.join(target, name);
    if (await exists(there) && await isRunning(there)) return { ok: false, reason: 'Close Nekuro first, then run this again.' };
  }

  const staging = path.join(distDir, BUILDING);
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  try {
    log('Copying the Electron runtime...');
    await copyElectron(electronDir, staging);
    log('Copying the app...');
    await copyApp(projectDir, path.join(staging, 'resources', 'app'));
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true });
    throw err;
  }

  // The swap: the old build moves aside, the new one takes its name, the old
  // one is deleted. Everything happens inside dist. If any step fails, the
  // old build is put back where it was (so a failed swap never leaves dist
  // without a working build) and the staging folder is removed.
  const old = path.join(distDir, OLD);
  try {
    await fs.rm(old, { recursive: true, force: true });
    if (await exists(target)) await rename(target, old);
    await rename(staging, target);
    await fs.rm(old, { recursive: true, force: true });
  } catch (err) {
    if (await exists(old) && !(await exists(target))) {
      try {
        await rename(old, target);
      } catch {
        // The swap error is the one to report; the restore only helps.
      }
    }
    await fs.rm(staging, { recursive: true, force: true });
    throw err;
  }
  return { ok: true, exePath };
}

// ---------------------------------------------------------------- main

const here = path.dirname(fileURLToPath(import.meta.url));
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const projectDir = path.resolve(here, '..');
  try {
    // The icon comes from the project itself; write it if it is missing.
    const iconFile = path.join(projectDir, 'src', 'ui', 'assets', 'app.ico');
    if (!(await exists(iconFile))) await writeIconFile(iconFile);
    const result = await buildPackage({
      projectDir,
      distDir: path.join(projectDir, 'dist'),
      electronDir: path.join(projectDir, 'node_modules', 'electron', 'dist'),
    });
    if (!result.ok) {
      console.error(result.reason);
      process.exit(1);
    }
    console.log(result.exePath);
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  }
}