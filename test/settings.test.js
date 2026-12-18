import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { loadSettings } from '../src/core/settings.js';

const win = path.win32;

async function setup() {
  const base = await fs.mkdtemp(win.join(os.tmpdir(), 'la-settings-'));
  const nodePath = win.join(base, 'node.exe');
  const gitPath = win.join(base, 'git.exe');
  const modelStarter = win.join(base, 'Start Qwen4.bat');
  for (const file of [nodePath, gitPath, modelStarter]) await fs.writeFile(file, 'x\n');
  const file = win.join(base, 'settings.json');
  const good = { nodePath, nodeMajor: 26, gitPath, modelStarter, modelUrl: 'http://127.0.0.1:8080' };
  return { base, file, good, nodePath, gitPath, modelStarter };
}

async function write(ctx, value) {
  await fs.writeFile(ctx.file, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
}

test('settings: a good file', async () => {
  const ctx = await setup();
  await write(ctx, ctx.good);
  const result = await loadSettings(ctx.file);
  assert.equal(result.ok, true);
  assert.deepEqual(result.settings, ctx.good);
});

test('settings: a missing or unreadable file', async () => {
  const ctx = await setup();
  const missing = await loadSettings(win.join(ctx.base, 'settings.json'));
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /does not exist/);

  const noFile = await loadSettings('');
  assert.equal(noFile.ok, false);

  await write(ctx, '{ broken');
  const broken = await loadSettings(ctx.file);
  assert.equal(broken.ok, false);
  assert.match(broken.reason, /not valid JSON/);

  await write(ctx, '[1, 2]');
  const array = await loadSettings(ctx.file);
  assert.equal(array.ok, false);
  assert.match(array.reason, /object/);
});

test('settings: every value must be present', async () => {
  const ctx = await setup();
  for (const key of ['nodePath', 'nodeMajor', 'gitPath', 'modelStarter', 'modelUrl']) {
    const value = { ...ctx.good };
    delete value[key];
    await write(ctx, value);
    const result = await loadSettings(ctx.file);
    assert.equal(result.ok, false, `${key} missing should be refused`);
    assert.match(result.reason, new RegExp(key, 'i'));
  }
});

test('settings: every value must have the right type', async () => {
  const ctx = await setup();
  const wrong = [
    ['nodePath', 26],
    ['nodePath', ''],
    ['nodePath', 'node.exe'],
    ['gitPath', null],
    ['modelStarter', ['a']],
    ['nodeMajor', '26'],
    ['nodeMajor', 26.5],
    ['nodeMajor', 0],
    ['modelUrl', 8080],
  ];
  for (const [key, value] of wrong) {
    await write(ctx, { ...ctx.good, [key]: value });
    const result = await loadSettings(ctx.file);
    assert.equal(result.ok, false, `${key} = ${JSON.stringify(value)} should be refused`);
    assert.match(result.reason, new RegExp(key, 'i'));
  }
});

test('settings: the files must exist', async () => {
  const ctx = await setup();
  for (const key of ['nodePath', 'gitPath', 'modelStarter']) {
    await write(ctx, { ...ctx.good, [key]: win.join(ctx.base, 'gone.exe') });
    const result = await loadSettings(ctx.file);
    assert.equal(result.ok, false, `${key} pointing nowhere should be refused`);
    assert.match(result.reason, /does not exist/);
    assert.match(result.reason, new RegExp(key, 'i'));
  }

  // A folder is not a file.
  await write(ctx, { ...ctx.good, nodePath: ctx.base });
  const dir = await loadSettings(ctx.file);
  assert.equal(dir.ok, false);
  assert.match(dir.reason, /does not exist/);
});

test('settings: modelUrl must be http://127.0.0.1:<port>', async () => {
  const ctx = await setup();
  const bad = [
    'http://localhost:8080',
    'https://127.0.0.1:8080',
    'http://127.0.0.1',
    'http://127.0.0.1:0',
    'http://127.0.0.1:70000',
    'http://192.168.1.5:8080',
    'http://127.0.0.1:8080/',
    '',
  ];
  for (const modelUrl of bad) {
    await write(ctx, { ...ctx.good, modelUrl });
    const result = await loadSettings(ctx.file);
    assert.equal(result.ok, false, `${modelUrl} should be refused`);
    assert.match(result.reason, /modelUrl/i);
  }

  await write(ctx, { ...ctx.good, modelUrl: 'http://127.0.0.1:9090' });
  const ok = await loadSettings(ctx.file);
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.modelUrl, 'http://127.0.0.1:9090');
});