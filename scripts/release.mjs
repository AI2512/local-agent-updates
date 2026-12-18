// release.mjs — makes a new version and puts it on the GitHub page.
//
//   node scripts/release.mjs 1.1.0                             makes it, and gives the project this version
//   npm run setup                                              the Setup of this version
//   node scripts/release.mjs 1.1.0 --publish                   uploads both
//   node scripts/release.mjs --new-key <github name>/<page>    once, at the very start
//
// What is new stands in src/main/update/changelog.js. Without an entry nothing is made.
//
// The update goes to dist-update\<version>: update-<version>.bin and latest.json,
// the signed note. The private key lies outside the project (KEY_FILE). Without it
// nobody can make an update the installed apps accept, not even the owner: keep a
// copy of it somewhere safe.

import { execFile } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { APP_PACKAGE_KEYS } from './package.mjs';
import { findPrivate, privatePatterns } from './setup.mjs';
import { pack, readNote, sha256, signNote, unpack } from '../src/main/update/bundle.js';
import { CHANGELOG, newsLines, releaseText } from '../src/main/update/changelog.js';
import { compareVersions, isVersion } from '../src/main/update/store.js';

const run = promisify(execFile);
export const KEY_FILE = process.env.NEKURO_RELEASE_KEY || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'release-key', 'update-key.pem');

// What goes into an update: the same files as in the packaged app, without what
// belongs to one PC (config, Node).
export async function stage({ projectDir, version, dir }) {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  for (const part of ['src', 'extension']) await fs.cp(path.join(projectDir, part), path.join(dir, part), { recursive: true });
  const apk = path.join(projectDir, 'dist', 'Nekuro.apk');
  if (await fs.stat(apk).then(() => true, () => false)) {
    await fs.mkdir(path.join(dir, 'src', 'phone'), { recursive: true });
    await fs.copyFile(apk, path.join(dir, 'src', 'phone', 'Nekuro.apk'));
  }
  const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
  const slim = Object.fromEntries(APP_PACKAGE_KEYS.map((key) => [key, key === 'version' ? version : pkg[key]]));
  await fs.writeFile(path.join(dir, 'package.json'), `${JSON.stringify(slim, null, 2)}\n`);
}

export async function makeRelease({ projectDir, version, news, electron, privateKey, outDir, words = [], date = new Date() }) {
  if (!isVersion(version)) throw new Error('The version must look like 1.2.3.');
  if (news.length === 0) throw new Error('Say what is new, at least one line.');
  const dir = path.join(outDir, version);
  const app = path.join(dir, 'app');
  await stage({ projectDir, version, dir: app });
  const found = await findPrivate(app, privatePatterns(words));
  if (found.length > 0) throw new Error(`Private data would go into the update:\n${found.join('\n')}`);
  const file = `update-${version}.bin`;
  const buffer = await pack(app);
  const text = signNote({ version, date: date.toISOString().slice(0, 10), news, electron, file, size: buffer.length, sha256: sha256(buffer) }, privateKey);
  // What an installed app would do with it.
  const note = readNote(text, createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }));
  if (note === null) throw new Error('The signed note cannot be read again.');
  await unpack(buffer, path.join(dir, 'check'));
  await fs.rm(path.join(dir, 'check'), { recursive: true, force: true });
  await fs.writeFile(path.join(dir, file), buffer);
  await fs.writeFile(path.join(dir, 'latest.json'), text);
  return { dir, note, files: [path.join(dir, 'latest.json'), path.join(dir, file)] };
}

async function newKey(projectDir, page) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(page || '')) throw new Error('Give the page as <github name>/<page>.');
  let key;
  if (await fs.stat(KEY_FILE).then(() => true, () => false)) key = createPrivateKey(await fs.readFile(KEY_FILE, 'utf8')); // never overwritten
  else {
    key = generateKeyPairSync('ed25519').privateKey;
    await fs.mkdir(path.dirname(KEY_FILE), { recursive: true });
    await fs.writeFile(KEY_FILE, key.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx' });
  }
  const file = path.join(projectDir, 'src', 'main', 'update', 'release.js');
  const pem = createPublicKey(key).export({ type: 'spki', format: 'pem' }).trim();
  const text = (await fs.readFile(file, 'utf8'))
    .replace(/export const UPDATE_ADDRESS = [^;]+;/, `export const UPDATE_ADDRESS = 'https://github.com/${page}/releases/latest/download';`)
    .replace(/export const UPDATE_KEY = [^;]+;/, `export const UPDATE_KEY = \`${pem}\`;`);
  await fs.writeFile(file, text);
  return page;
}

const SETUP_NOTE = `## Download

New here? Download **Nekuro-Setup.exe** and open it. You already have the app? Then it offers this version by itself.

The other two files are for the app: it updates itself with them.`;

// The Setup of this version, built after the last change of the code. Windows shows the
// name people download, and GitHub does not allow spaces in it.
export async function readySetup(projectDir, version) {
  const dir = path.join(projectDir, 'dist-setup');
  const built = JSON.parse(await fs.readFile(path.join(dir, 'setup.json'), 'utf8').catch(() => '{}'));
  if (built.version !== version) throw new Error(`dist-setup has no Setup of version ${version}. Run "npm run setup" first.`);
  for (const part of ['src', 'extension', 'installer']) {
    for (const entry of await fs.readdir(path.join(projectDir, part), { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name);
      if (entry.isFile() && (await fs.stat(file)).mtimeMs > built.at) throw new Error(`${file} was changed after the Setup was built. Run "npm run setup" again.`);
    }
  }
  const target = path.join(dir, 'Nekuro-Setup.exe');
  await fs.copyFile(path.join(dir, 'Nekuro Setup.exe'), target);
  return target;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const projectDir = path.resolve(path.dirname(self), '..');
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--new-key') console.log(`Updates come from ${await newKey(projectDir, args[1])} now. The private key is in ${KEY_FILE}.`);
    else {
      const publish = args.includes('--publish');
      const [version] = args.filter((a) => a !== '--publish');
      const entry = CHANGELOG.find((e) => e.version === version);
      if (!entry) throw new Error(`Write what is new in ${version} first: src/main/update/changelog.js.`);
      const news = newsLines(entry);
      const { UPDATE_ADDRESS, UPDATE_KEY } = await import('../src/main/update/release.js');
      const privateKey = createPrivateKey(await fs.readFile(KEY_FILE, 'utf8'));
      const mine = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).trim();
      if (!UPDATE_ADDRESS || UPDATE_KEY !== mine) throw new Error('The app does not know this key. Run --new-key first.');
      const electron = (await fs.readFile(path.join(projectDir, 'node_modules', 'electron', 'dist', 'version'), 'utf8')).trim().replace(/^v/, '');
      const page = UPDATE_ADDRESS.split('/').slice(3, 5).join('/');
      const released = publish ? JSON.parse((await run('gh', ['release', 'list', '--repo', page, '--json', 'tagName', '--limit', '100'])).stdout).map((r) => r.tagName.replace(/^v/, '')).filter(isVersion) : [];
      for (const old of released) if (compareVersions(version, old) <= 0) throw new Error(`Version ${old} is out already. The new one must be higher.`);
      const made = await makeRelease({ projectDir, version, news, electron, privateKey, outDir: path.join(projectDir, 'dist-update'), words: [os.userInfo().username] });
      // The project carries the version it released.
      const pkgFile = path.join(projectDir, 'package.json');
      await fs.writeFile(pkgFile, (await fs.readFile(pkgFile, 'utf8')).replace(/"version": "[^"]+"/, `"version": "${version}"`));
      const setup = publish ? await readySetup(projectDir, version) : null;
      console.log(`Version ${version}: ${(made.note.size / 1e6).toFixed(2)} MB, signed. ${made.dir}`);
      if (publish) {
        const { stdout } = await run('gh', ['release', 'create', `v${version}`, setup, ...made.files, '--repo', page, '--title', `Nekuro ${version}`, '--notes', `${releaseText(entry)}\n\n${SETUP_NOTE}`], { maxBuffer: 1 << 24 });
        console.log(`Released: ${stdout.trim()}`);
      }
    }
  } catch (err) {
    console.error([err.message, err.stderr].filter(Boolean).join('\n'));
    process.exit(1);
  }
}
