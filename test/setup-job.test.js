// setup-job.test.js — the whole "Set up Qwen" job with small files from a real web
// server, a real .zip and a pretended Qwen4: install, pause, restart, switch, fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createSetup } from '../src/main/setup/setup.js';
import { readChosen } from '../src/main/setup/chosen.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const body = (seed, size) => Buffer.alloc(size, 0).map((_, i) => (i * seed + (i >> 7)) & 255);

async function world(t, { slow = false } = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'la-job-'));
  const dataDir = path.join(base, 'data');
  const folder = path.join(base, 'Мой Qwen4'); // a name cmd.exe and tar.exe must cope with
  await fs.mkdir(dataDir);
  // A llama.cpp like the real one: files at the top of the .zip.
  await fs.mkdir(path.join(base, 'zip'));
  await fs.writeFile(path.join(base, 'zip', 'llama-server.exe'), 'program');
  await fs.writeFile(path.join(base, 'zip', 'ggml.dll'), 'library');
  await fs.mkdir(path.join(base, 'msvc'));
  await fs.writeFile(path.join(base, 'msvc', 'msvcp140.dll'), 'runtime');
  childProcess.execFileSync('C:\\Windows\\System32\\tar.exe', ['-a', '-cf', path.join(base, 'llama.zip'), '-C', path.join(base, 'zip'), 'llama-server.exe', 'ggml.dll']);

  const shared = body(7, 60000);
  const store = {
    'llama.zip': await fs.readFile(path.join(base, 'llama.zip')),
    'un-1.gguf': body(3, 90000), 'un-2.gguf': shared, 'or-1.gguf': body(5, 80000), 'or-2.gguf': shared, 'eyes.gguf': body(11, 20000),
  };
  const asked = [];
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    asked.push(name);
    const from = Number((/bytes=(\d+)-/.exec(req.headers.range || '') || [0, 0])[1]);
    if (!store[name]) { res.writeHead(404); res.end(); return; }
    const rest = store[name].subarray(from);
    res.writeHead(from > 0 ? 206 : 200, from > 0 ? { 'content-range': `bytes ${from}-${store[name].length - 1}/${store[name].length}` } : {});
    if (slow && name === 'or-1.gguf' && from === 0) res.write(rest.subarray(0, 30000)); // then silence
    else res.end(rest);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(async () => { server.closeAllConnections(); server.close(); await fs.rm(base, { recursive: true, force: true }); });
  const file = (name) => ({ name, url: `http://127.0.0.1:${server.address().port}/${name}`, size: store[name].length, sha256: sha(store[name]) });
  const catalog = {
    models: [{ id: 'uncensored', title: 'U', about: '', files: [file('un-1.gguf'), file('un-2.gguf')] }, { id: 'original', title: 'O', about: '', files: [file('or-1.gguf'), file('or-2.gguf')] }],
    runtimes: { vulkan: { id: 'vulkan', title: 'V', files: [file('llama.zip')] } },
    vision: file('eyes.gguf'),
  };
  const qwen = { state: 'offline', tasks: 0, reloads: 0, starts: 0, stops: 0, answer: { ok: true }, failure: null, needs: true };
  const connection = {
    url: () => 'http://127.0.0.1:18080',
    reload: async () => { qwen.reloads += 1; qwen.needs = (await readChosen(dataDir)) === null; },
    health: async () => qwen.state,
    start: async () => { qwen.starts += 1; if (!qwen.failure) qwen.state = 'ready'; return { ok: true }; },
    stop: async () => { qwen.stops += 1; qwen.state = 'offline'; return { ok: true }; },
    ask: async () => qwen.answer, lastFailure: async () => qwen.failure,
    tasksRunning: () => qwen.tasks > 0, needsModel: () => qwen.needs,
  };
  const events = [];
  const awake = [];
  const open = () => createSetup({
    dataDir, fetch, catalog, connection, libraries: path.join(base, 'msvc'), pollMs: 5, totalmem: () => 32 * 1024 ** 3, emit: (e) => events.push(e), keepAwake: (on) => awake.push(on),
    execFile: (f, a, o, cb) => (/tar\.exe$/.test(f) ? childProcess.execFile(f, a, o, cb) : cb(new Error('no card'))),
    pickFolder: async () => ({ path: base }),
  });
  const there = (...p) => fs.stat(path.join(folder, ...p)).then(() => true, () => false);
  return { base, dataDir, folder, store, asked, qwen, events, awake, open, there };
}

test('a fresh install downloads, unpacks, connects, starts and asks Qwen once', async (t) => {
  const w = await world(t);
  const setup = await w.open();
  const before = await setup.actions.info({ folder: w.folder });
  assert.equal(before.needed, true);
  assert.equal(before.models[1].missing, 140000);
  const started = await setup.actions.start({ model: 'original', vision: true, folder: w.folder });
  assert.equal(started.ok, true);
  await setup.whenIdle();
  const { job } = await setup.actions.info();
  assert.equal(job.state, 'done', job.reason);
  assert.deepEqual([w.qwen.starts, w.qwen.stops], [1, 0]);
  assert.equal(await w.there('llama.cpp', 'llama-server.exe'), true);
  assert.equal(await w.there('llama.cpp', 'msvcp140.dll'), true, 'the Visual C++ runtime lies next to it');
  assert.equal(await w.there('downloads'), false, 'the .zip files are gone');
  assert.equal(await w.there('logs'), false);
  const bat = await fs.readFile(path.join(w.folder, 'Start Qwen4.bat'), 'latin1');
  assert.match(bat, /--port 18080 /);
  assert.match(bat, /-m "models\\or-1\.gguf".*--mmproj "models\\eyes\.gguf"/);
  assert.deepEqual(await readChosen(w.dataDir), { starter: path.join(w.folder, 'Start Qwen4.bat'), folder: w.folder, model: 'original', vision: true });
  assert.equal(await fs.stat(path.join(w.dataDir, 'setup-job.json')).catch(() => null), null);
  assert.deepEqual(w.awake, [true, false]);
  const stages = [...new Set(w.events.filter((e) => e.job).map((e) => e.job.stage))];
  assert.deepEqual(stages, ['files', 'unpack', 'connect', 'start', 'test', 'done']);
  assert.equal((await setup.actions.info()).needed, false);
  const now = await setup.actions.current();
  assert.deepEqual([now.needed, now.title, now.chosen.vision], [false, 'O', true]);
});

test('Pause, a restart of the app, and it goes on with the same bytes', async (t) => {
  const w = await world(t, { slow: true });
  const first = await w.open();
  await first.actions.start({ model: 'original', vision: false, folder: w.folder });
  while (!(await fs.stat(path.join(w.folder, 'models', 'or-1.gguf.part')).then((s) => s.size >= 30000, () => false))) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await first.actions.start({ model: 'uncensored', folder: w.folder })).ok, false, 'one job at a time');
  assert.equal((await first.actions.pause()).job.state, 'paused');

  const second = await w.open();
  const { job } = await second.actions.info();
  assert.equal(job.state, 'paused', 'a paused job waits for the person');
  assert.equal(job.done, 30000);
  await second.actions.resume();
  await second.whenIdle();
  assert.equal((await second.actions.info()).job.state, 'done');
  assert.deepEqual(w.asked, ['llama.zip', 'or-1.gguf', 'or-1.gguf', 'or-2.gguf'], 'nothing finished is downloaded again');
});

test('a job that was running when the app closed goes on by itself', async (t) => {
  const w = await world(t);
  await fs.writeFile(path.join(w.dataDir, 'setup-job.json'), JSON.stringify({ model: 'uncensored', vision: false, folder: w.folder, runtime: 'vulkan', paused: false }));
  const setup = await w.open();
  await setup.whenIdle();
  assert.equal((await setup.actions.info()).job.state, 'done');
});

test('switching waits for the person, keeps a running task, and downloads only what is new', async (t) => {
  const w = await world(t);
  const setup = await w.open();
  await setup.actions.start({ model: 'uncensored', vision: false, folder: w.folder });
  await setup.whenIdle();
  w.asked.length = 0;
  w.qwen.tasks = 1; // Qwen works on a task meanwhile
  assert.equal((await setup.actions.info({ folder: w.folder })).models[1].missing, 80000);
  await setup.actions.start({ model: 'original', vision: true, folder: w.folder });
  await setup.whenIdle();
  assert.deepEqual((await setup.actions.info()).job.state, 'waiting');
  assert.deepEqual(w.asked, ['or-1.gguf', 'eyes.gguf'], 'the shared file and llama.cpp are not downloaded again');
  assert.equal(w.qwen.stops, 0);
  assert.match((await readChosen(w.dataDir)).model, /uncensored/);
  assert.match((await setup.actions.switchNow()).reason, /A task is running/);
  w.qwen.tasks = 0;
  assert.equal((await setup.actions.switchNow()).ok, true);
  await setup.whenIdle();
  assert.equal((await setup.actions.info()).job.state, 'done');
  assert.deepEqual([w.qwen.stops, w.qwen.starts], [1, 2]);
  assert.equal((await readChosen(w.dataDir)).model, 'original');
});

test('a start that fails says why, and Try again downloads nothing', async (t) => {
  const w = await world(t);
  w.qwen.failure = 'The graphics card or the RAM ran out of memory.';
  const setup = await w.open();
  await setup.actions.start({ model: 'original', vision: false, folder: w.folder });
  await setup.whenIdle();
  const failed = (await setup.actions.info()).job;
  assert.equal(failed.state, 'failed');
  assert.match(failed.reason, /did not start\. The graphics card/);
  w.asked.length = 0;
  w.qwen.failure = null;
  await setup.actions.resume();
  await setup.whenIdle();
  assert.equal((await setup.actions.info()).job.state, 'done');
  assert.deepEqual(w.asked, []);
});

test('Restart stops and starts him, but never during a task', async (t) => {
  const w = await world(t);
  const setup = await w.open();
  w.qwen.state = 'ready';
  w.qwen.tasks = 1;
  assert.match((await setup.actions.restart()).reason, /A task is running/);
  w.qwen.tasks = 0;
  assert.equal((await setup.actions.restart()).ok, true);
  assert.deepEqual([w.qwen.stops, w.qwen.starts, w.qwen.state], [1, 1, 'ready']);
  w.qwen.state = 'offline';
  await setup.actions.restart();
  assert.deepEqual([w.qwen.stops, w.qwen.starts], [1, 2], 'nothing to stop');
});

test('a file that is gone from the page ends the job with a reason; Cancel clears it', async (t) => {
  const w = await world(t);
  delete w.store['or-2.gguf'];
  const setup = await w.open();
  await setup.actions.start({ model: 'original', vision: false, folder: w.folder });
  await setup.whenIdle();
  assert.match((await setup.actions.info()).job.reason, /HTTP 404/);
  await setup.actions.cancel();
  assert.equal((await setup.actions.info()).job, null);
  assert.equal((await (await w.open()).actions.info()).job, null);
});

test('an existing Qwen4 folder is connected without a download', async (t) => {
  const w = await world(t);
  const setup = await w.open();
  assert.match((await setup.actions.useExisting()).reason, /There is no "Start Qwen4\.bat"/);
  await fs.writeFile(path.join(w.base, 'Start Qwen4.bat'), 'x');
  assert.deepEqual(await setup.actions.useExisting(), { ok: true, used: true });
  assert.equal((await setup.actions.info()).needed, false);
  assert.deepEqual(w.asked, []);
  // The person's folder has files in it, so a new model would go next to them.
  assert.equal((await setup.actions.pickFolder()).folder, path.join(w.base, 'Qwen4'));
});
