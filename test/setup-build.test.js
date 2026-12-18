// setup-build.test.js — what goes into "Nekuro Setup.exe": the app with its
// own Node and settings for any PC, and nothing private.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findPrivate, INSTALLED_SETTINGS, LIBRARIES, prepareSource, privatePatterns } from '../scripts/setup.mjs';
import { loadSettings } from '../src/core/settings.js';

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function project(t, source = '// main\n') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'la-setup-build-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await write(path.join(dir, 'package.json'), JSON.stringify({ name: 'local-agent', version: '0.1.0', type: 'module', main: 'src/main/main.js' }));
  await write(path.join(dir, 'src', 'main', 'main.js'), source);
  await write(path.join(dir, 'config', 'settings.json'), JSON.stringify({ nodePath: 'D:\\LocalAI\\node26\\node.exe' }));
  await write(path.join(dir, 'electron', 'electron.exe'), 'EXE');
  await write(path.join(dir, 'node', 'node.exe'), 'NODE');
  await write(path.join(dir, 'node', 'LICENSE'), 'MIT');
  for (const name of LIBRARIES) await write(path.join(dir, 'system', name), name);
  return { projectDir: dir, outDir: path.join(dir, 'dist-setup'), electronDir: path.join(dir, 'electron'), nodeExe: path.join(dir, 'node', 'node.exe'), librariesDir: path.join(dir, 'system') };
}

test('the installer copy has its own Node and no path of this laptop', async (t) => {
  const options = await project(t);
  const source = await prepareSource(options);
  const app = path.join(source, 'resources', 'app');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(app, 'config', 'settings.json'), 'utf8')), INSTALLED_SETTINGS);
  const settings = await loadSettings(path.join(app, 'config', 'settings.json'));
  assert.equal(settings.ok, true, settings.reason);
  assert.equal(settings.settings.nodePath, path.join(app, 'runtime', 'node.exe'));
  assert.equal(settings.needsModel, true);
  assert.deepEqual((await fs.readdir(path.join(app, 'runtime', 'msvc'))).sort(), LIBRARIES);
  // The project's own settings are not touched.
  assert.match(await fs.readFile(path.join(options.projectDir, 'config', 'settings.json'), 'utf8'), /LocalAI/);
});

test('private data stops the build', async (t) => {
  for (const secret of [`const token = '${1234567890}:AA${'abcdefghijklmnopqrstuvwxyz0123456789'}';`, 'https://blue-river-stone-hill.trycloudflare.com', 'C:\\\\Users\\\\somebody\\\\x', '// made by Builder']) {
    await assert.rejects(prepareSource({ ...(await project(t, secret)), words: ['builder'] }), /Private data/, secret);
  }
});

test('nothing private is in the app itself', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const patterns = privatePatterns([os.userInfo().username]);
  for (const part of ['src', 'extension']) assert.deepEqual(await findPrivate(path.join(root, part), patterns), []);
});

test('the installers ask Windows whether the app runs; a file that cannot be written is not "open"', async () => {
  const read = (name) => fs.readFile(new URL(`../installer/${name}`, import.meta.url), 'utf8');
  const common = await read('common.iss');
  assert.match(common, /FROM Win32_Process WHERE Name = /);
  assert.doesNotMatch(common, /TFileStream/);
  for (const name of ['local-agent.iss', 'update.iss']) assert.match(await read(name), /MayChange\(/, `${name} asks for administrator rights where the folder needs them`);
  // With administrator rights the app is opened through Explorer, or Qwen would have them too.
  assert.match(common, /explorer\.exe"; Parameters: """\{code:ProgramFile\}.*Check: IsAdmin/);
});
