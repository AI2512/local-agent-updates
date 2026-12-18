// setup-parts.test.js — the parts of "Set up Qwen": the PC check, the starter,
// the folder rules, the settings of an installed app and stopping the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseNvidia, pickLoadMode, pickRuntime, pickThreads, readPc, warningsFor, freeSpace, suggestFolder } from '../src/main/setup/pc.js';
import { starterText, writeStarter } from '../src/main/setup/starter.js';
import { folderProblem, hasFile, missingBytes, noteFile, reuseFile, settleFolder, NOTE_NAME } from '../src/main/setup/folder.js';
import { findGit, readChosen, STARTER_NAME, writeChosen } from '../src/main/setup/chosen.js';
import { createModelStopper } from '../src/main/setup/model-stopper.js';
import { loadSettings } from '../src/core/settings.js';

const GB = 1024 ** 3;
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function tmp(t, name = 'la-setup-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), name));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('the card decides which llama.cpp is downloaded', () => {
  const card = (name, driver) => ({ name, driver, memoryMb: 8151 });
  assert.deepEqual(parseNvidia('NVIDIA GeForce RTX 5060 Laptop GPU, 591.86, 8151\r\n'), card('NVIDIA GeForce RTX 5060 Laptop GPU', 591.86));
  assert.equal(parseNvidia('NVIDIA-SMI has failed'), null);
  assert.equal(pickRuntime(card('NVIDIA GeForce RTX 5060 Laptop GPU', 591.86)), 'cuda13');
  assert.equal(pickRuntime(card('NVIDIA GeForce RTX 3060', 560.94)), 'cuda12');
  assert.equal(pickRuntime(card('NVIDIA GeForce RTX 5070', 572.16)), 'vulkan', 'a new card with an old driver');
  assert.equal(pickRuntime(card('NVIDIA GeForce GTX 1060', 512.0)), 'vulkan');
  assert.equal(pickRuntime(null), 'vulkan');
});

test('the threads follow the processor; this laptop keeps its 16', () => {
  assert.deepEqual([0, 4, 6, 8, 12, 16, 24, 64].map(pickThreads), [8, 4, 6, 8, 8, 11, 16, 16]);
});

test('a PC with little RAM reads the model from the disk instead of loading it', async () => {
  assert.deepEqual([8, 16, 24, 31.4, 64].map((n) => pickLoadMode(n * GB)), ['auto', 'auto', 'auto', 'none', 'none']);
  assert.match(await starterText({ model: 'a.gguf', vision: null, threads: 8, loadMode: 'auto' }), / --load-mode auto --lazy-mode on /);
});

test('a weaker PC is warned, the tuned one is not', () => {
  const good = { nvidia: { name: 'RTX 5060', driver: 591.8, memoryMb: 8151 }, cards: [], ram: 31.4 * GB };
  assert.deepEqual(warningsFor(good), []);
  assert.match(warningsFor({ ...good, ram: 15.7 * GB }).join(), /16 GB of RAM/);
  assert.match(warningsFor({ ...good, nvidia: { ...good.nvidia, memoryMb: 6144 } }).join(), /6 GB of memory/);
  assert.match(warningsFor({ ...good, nvidia: null, cards: ['AMD Radeon RX 7800'] }).join(), /AMD Radeon RX 7800 is not an NVIDIA card/);
});

test('a PC that answers nothing still gets safe values', async () => {
  const pc = await readPc({ execFile: (f, a, o, cb) => cb(new Error('no')), totalmem: () => 16 * GB });
  assert.equal(pc.card, null);
  assert.equal(pc.runtime, 'vulkan');
  assert.equal(pc.threads, 8);
  assert.equal(pc.warnings.length, 2);
  const virtual = await readPc({ execFile: (f, a, o, cb) => (/nvidia/.test(f) ? cb(new Error('no')) : cb(null, '{"cores":12,"cards":["Microsoft Basic Display Adapter","Intel(R) Arc(TM)"]}')), totalmem: () => 64 * GB });
  assert.equal(virtual.card, 'Intel(R) Arc(TM)');
});

test('the starter is for cmd.exe: ASCII, Windows line ends, no path of this PC', async (t) => {
  const text = await starterText({ model: 'a-00001-of-00002.gguf', vision: 'mmproj.gguf', threads: 8 });
  assert.match(text, /^[\x09\x0a\x0d\x20-\x7e]*$/);
  assert.equal(text.split('\n').filter((l) => l !== '' && !l.endsWith('\r')).length, 0);
  assert.match(text, /cd \/d "%~dp0"/);
  assert.doesNotMatch(text, /[A-Z]:\\/);
  assert.match(text, /-m "models\\a-00001-of-00002\.gguf" --alias qwen4 .*-t 8 .*--mmproj "models\\mmproj\.gguf" --no-mmproj-offload/);
  assert.match(text, /set "GGML_CUDA_NO_PINNED=1"/);
  assert.doesNotMatch(text, /\{\{|powershell/i, 'every place is filled, and nothing in it looks like a hidden script');
  assert.doesNotMatch(await starterText({ model: 'a.gguf', vision: null, threads: 8 }), /mmproj/);
  await assert.rejects(starterText({ model: 'a&b.gguf', threads: 8 }));
  const dir = await tmp(t);
  assert.equal(await writeStarter(dir, { model: 'a.gguf', vision: null, threads: 8 }), path.join(dir, STARTER_NAME));
});

test('the starter has the same settings as the one this laptop runs', async (t) => {
  const real = await fs.readFile('D:\\LocalAI\\Start Qwen4.bat', 'utf8').catch(() => null);
  if (real === null) return t.skip('only on the laptop it was tuned on');
  const flags = (text) => text.split(/\r?\n/).find((l) => l.startsWith('"llama.cpp')).replace(/models\\[^"]+/g, 'FILE').trim();
  assert.equal(flags(await starterText({ model: 'a.gguf', vision: 'b.gguf', threads: 16 })), flags(real));
});

test('the model gets its own folder; a folder the starter cannot use is refused', async (t) => {
  const dir = await tmp(t);
  assert.equal(await settleFolder(dir), dir, 'an empty folder is used as it is');
  await fs.writeFile(path.join(dir, 'photo.jpg'), 'x');
  assert.equal(await settleFolder(dir), path.join(dir, 'Qwen4'));
  await fs.writeFile(path.join(dir, NOTE_NAME), '{}');
  assert.equal(await settleFolder(dir), dir, 'a folder that is ours already');
  assert.equal(await folderProblem(path.join(dir, 'Мои модели & co', 'Qwen4')), null);
  assert.match(await folderProblem(path.join(dir, '100%')), /characters/);
  assert.match(await folderProblem('\\\\nas\\models'), /network/);
  assert.match(await folderProblem('models'), /Choose a folder/);
  assert.ok(await freeSpace(path.join(dir, 'not', 'there')) > 0);
  assert.match(await suggestFolder(), /Qwen4$/);
});

test('a checked file is not read again, a changed one is', async (t) => {
  const dir = await tmp(t);
  await fs.mkdir(path.join(dir, 'models'));
  const body = Buffer.from('the model');
  const file = { name: 'm.gguf', size: body.length, sha256: sha(body) };
  assert.equal(await missingBytes(dir, 'models', [file]), body.length);
  await fs.writeFile(path.join(dir, 'models', 'm.gguf'), body);
  assert.equal(await hasFile(dir, 'models', file), false, 'a look alone does not trust it');
  let reads = 0;
  assert.equal(await hasFile(dir, 'models', file, { onCheck: () => { reads += 1; } }), true);
  assert.equal(await hasFile(dir, 'models', file, { onCheck: () => { reads += 1; } }), true);
  assert.equal(reads, 1);
  assert.equal(await missingBytes(dir, 'models', [file]), 0);
  await fs.writeFile(path.join(dir, 'models', 'm.gguf'), Buffer.from('the MODEL'));
  assert.equal(await hasFile(dir, 'models', file, { onCheck: () => {} }), false);
});

test('the second file both models share is used twice and counted once', async (t) => {
  const dir = await tmp(t);
  await fs.mkdir(path.join(dir, 'models'));
  const body = Buffer.from('shared');
  const first = { name: 'a-2.gguf', size: body.length, sha256: sha(body) };
  const second = { ...first, name: 'b-2.gguf' };
  await fs.writeFile(path.join(dir, 'models', first.name), body);
  await noteFile(dir, 'models', first);
  assert.equal(await missingBytes(dir, 'models', [second]), 0);
  assert.equal(await reuseFile(dir, 'models', second), true);
  assert.equal(await hasFile(dir, 'models', second), true);
  assert.equal((await fs.stat(path.join(dir, 'models', second.name))).nlink, 2);
});

test('an installed app: its own Node, Git when there is one, the model when there is one', async (t) => {
  const app = await tmp(t);
  await fs.mkdir(path.join(app, 'config'));
  await fs.mkdir(path.join(app, 'runtime'));
  await fs.writeFile(path.join(app, 'runtime', 'node.exe'), 'x');
  const file = path.join(app, 'config', 'settings.json');
  await fs.writeFile(file, JSON.stringify({ installed: true, nodePath: 'runtime\\node.exe', nodeMajor: 26, modelUrl: 'http://127.0.0.1:8080' }));
  const fresh = await loadSettings(file);
  assert.deepEqual(fresh, { ok: true, needsModel: true, settings: { nodePath: path.join(app, 'runtime', 'node.exe'), gitPath: '', modelStarter: '', nodeMajor: 26, modelUrl: 'http://127.0.0.1:8080' } });

  const data = await tmp(t);
  assert.equal(await readChosen(data), null);
  const starter = path.join(app, STARTER_NAME);
  await fs.writeFile(starter, 'x');
  await writeChosen(data, { starter, model: 'original', vision: true });
  assert.deepEqual(await readChosen(data), { starter, folder: app, model: 'original', vision: true });
  const ready = await loadSettings(file, { chosenStarter: starter, findGit: async () => starter });
  assert.equal(ready.needsModel, false);
  assert.equal(ready.settings.gitPath, starter);
  await fs.rm(starter);
  assert.equal(await readChosen(data), null, 'its folder was deleted');
  assert.equal(await findGit({}), '');
});

test('only a llama-server in a Start Qwen4 window is stopped', async () => {
  const ask = async (found) => {
    const calls = [];
    const stop = createModelStopper({ execFile: (f, a, o, cb) => { calls.push(path.win32.basename(f)); cb(null, /powershell/.test(f) ? JSON.stringify(found) : ''); } });
    return { result: await stop('http://127.0.0.1:8080'), calls };
  };
  const ours = { name: 'llama-server.exe', window: 4242, windowName: 'cmd.exe', command: 'C:\\WINDOWS\\system32\\cmd.exe  /K "D:\\Qwen4\\Start Qwen4.bat"' };
  assert.deepEqual(await ask(ours), { result: { ok: true }, calls: ['powershell.exe', 'taskkill.exe'] });
  for (const other of [{ ...ours, name: 'node.exe' }, { ...ours, command: 'cmd.exe /K other.bat' }, { ...ours, windowName: 'explorer.exe' }, { ...ours, window: 0 }]) {
    const { result, calls } = await ask(other);
    assert.equal(result.ok, false);
    assert.deepEqual(calls, ['powershell.exe']);
  }
});
