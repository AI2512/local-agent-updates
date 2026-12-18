// setup.js — "Set up Qwen": downloads llama.cpp and the chosen model, connects
// them to the app, starts Qwen4 and lets him answer once.
//
// One job at a time. Its plan (model, picture input, folder) is saved in
// setup-job.json, so it goes on after the app was closed or the PC restarted.
// What is already there and right is never downloaded again, so "Try again"
// and adding picture input later run the same steps and skip the finished ones.
//
// The stages: files → unpack → (switch) → connect → start → test. When another
// Qwen4 is running, the job waits before "switch" until the person says so:
// stopping him would end his task.

import fs from 'node:fs/promises';
import path from 'node:path';
import { MODELS, RUNTIMES, VISION, totalSize } from './catalog.js';
import { downloadFile } from './download.js';
import { changeNote, folderProblem, hasFile, missingBytes, noteFile, readNote, reuseFile, settleFolder } from './folder.js';
import { freeSpace, readPc, suggestFolder } from './pc.js';
import { readChosen, STARTER_NAME, writeChosen } from './chosen.js';

const win = path.win32;
const SPARE = 3 * 1024 ** 3; // room for unpacking llama.cpp, logs and a little air
const SPEED_WINDOW_MS = 10000;
const START_LIMIT_MS = 15 * 60 * 1000; // a hard disk reads 35 GB slowly
const STOPPED = Symbol('stopped');

export async function createSetup({
  dataDir, fetch, execFile, totalmem, emit, env = process.env,
  connection, // { url, reload, health, start, stop, ask, lastFailure, tasksRunning, needsModel }
  pickFolder = async () => null, keepAwake = () => {},
  libraries = null, // a folder with the Microsoft runtime files llama.cpp needs (see unpack)
  now = () => Date.now(), pollMs = 1000, catalog = { models: MODELS, runtimes: RUNTIMES, vision: VISION },
}) {
  const { models: MODEL_LIST, runtimes, vision: picture } = catalog;
  const modelById = (id) => MODEL_LIST.find((m) => m.id === id) || null;
  const jobFile = win.join(dataDir, 'setup-job.json');
  let pc = null;
  let job = null; // { plan, stage, state, done, total, speed, reason }
  let stop = null; // the AbortController of the running job
  let running = null;
  let samples = [];
  let lastEmit = 0;

  const view = () => (job === null ? null : { ...job, plan: { ...job.plan } });

  function tell(patch, always = true) {
    Object.assign(job, patch);
    if (!always && now() - lastEmit < 400) return;
    lastEmit = now();
    emit({ type: 'setup', job: view() });
  }

  const savePlan = (paused) => fs.writeFile(jobFile, JSON.stringify({ ...job.plan, paused }));
  const pcInfo = async () => { pc = pc || await readPc({ execFile, totalmem, env }); return pc; };

  // The model files and picture input of a plan.
  const filesOf = (plan) => [...modelById(plan.model).files, ...(plan.vision ? [picture] : [])];

  async function runtimeReady(folder, runtime) {
    const there = await fs.stat(win.join(folder, 'llama.cpp', 'llama-server.exe')).then((s) => s.isFile(), () => false);
    return there && (await readNote(folder)).runtime === runtime;
  }

  // ---------------------------------------------------------------- files

  // Bytes per second over the last ten seconds, and the seconds left.
  function pace(done) {
    samples.push({ at: now(), done });
    while (samples.length > 2 && now() - samples[0].at > SPEED_WINDOW_MS) samples.shift();
    const first = samples[0];
    const seconds = (now() - first.at) / 1000;
    const speed = seconds >= 1 ? Math.max(0, (done - first.done) / seconds) : null;
    return { speed, left: speed > 0 ? Math.round((job.total - done) / speed) : null };
  }

  async function getFile(folder, sub, file, before) {
    await fs.mkdir(win.join(folder, sub), { recursive: true });
    const signal = stop.signal;
    const checking = (done) => tell({ phase: 'checking', file: file.name, done: before + done }, false);
    const ready = await hasFile(folder, sub, file, { signal, onCheck: checking }) || await reuseFile(folder, sub, file);
    if (signal.aborted) throw STOPPED;
    if (ready) return;
    samples = [];
    const result = await downloadFile({
      url: file.url, dest: win.join(folder, sub, file.name), size: file.size, sha256: file.sha256, fetch, signal,
      onProgress: (p) => {
        const done = before + (p.phase === 'checking' ? file.size : p.done);
        const rate = p.phase === 'downloading' ? pace(done) : { speed: null, left: null };
        tell({ phase: p.phase, file: file.name, done, checked: p.phase === 'checking' ? p.done / p.total : null, ...rate }, p.phase !== 'downloading' && p.phase !== 'checking');
      },
    });
    if (result.stopped) throw STOPPED;
    if (!result.ok) throw new Error(result.reason);
    await noteFile(folder, sub, file);
  }

  async function getAll({ folder, runtime, ...plan }) {
    const jobs = filesOf(plan).map((file) => ({ sub: 'models', file }));
    if (!(await runtimeReady(folder, runtime))) jobs.unshift(...runtimes[runtime].files.map((file) => ({ sub: 'downloads', file })));
    tell({ stage: 'files', total: totalSize(jobs.map((j) => j.file)), done: 0 });
    let before = 0;
    for (const { sub, file } of jobs) {
      await getFile(folder, sub, file, before);
      before += file.size;
      tell({ done: before });
    }
  }

  // ---------------------------------------------------------------- unpack

  async function unpack({ folder, runtime }) {
    if (await runtimeReady(folder, runtime)) return;
    tell({ stage: 'unpack', phase: null, speed: null, left: null });
    const fresh = win.join(folder, 'llama.cpp.new');
    const target = win.join(folder, 'llama.cpp');
    await fs.rm(fresh, { recursive: true, force: true });
    await fs.mkdir(fresh, { recursive: true });
    for (const file of runtimes[runtime].files) {
      // tar.exe is part of Windows 10 and 11 and opens .zip files. It cannot read
      // Cyrillic and other letters in a path, so it runs inside the folder.
      await new Promise((resolve, reject) => {
        execFile(win.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', `downloads\\${file.name}`, '-C', 'llama.cpp.new'],
          { cwd: folder, windowsHide: true, timeout: 600000 }, (err) => (err ? reject(new Error('llama.cpp could not be unpacked. Is the disk full?')) : resolve()));
      });
    }
    // llama.cpp needs the Visual C++ runtime, which a new Windows may not have. Next
    // to the program it is found first, without an installer that asks for an administrator.
    for (const name of libraries ? await fs.readdir(libraries).catch(() => []) : []) await fs.copyFile(win.join(libraries, name), win.join(fresh, name));
    if (!(await fs.stat(win.join(fresh, 'llama-server.exe')).catch(() => null))) throw new Error('llama.cpp was unpacked, but its program is missing.');
    try {
      await fs.rm(target, { recursive: true, force: true });
      await fs.rename(fresh, target);
    } catch {
      throw new Error('The old llama.cpp is still in use. Close the Qwen4 window, then try again.');
    }
    await changeNote(folder, (note) => { note.runtime = runtime; });
    await fs.rm(win.join(folder, 'downloads'), { recursive: true, force: true });
  }

  // ---------------------------------------------------------------- connect and start

  async function connect(plan) {
    tell({ stage: 'connect', phase: null, speed: null, left: null });
    const { threads, loadMode } = await pcInfo();
    // Loaded only here: when an antivirus blocks this file, the rest of the app still opens.
    const { writeStarter } = await import('./starter.js').catch(() => {
      throw new Error('A file of the app that connects Qwen4 cannot be opened. An antivirus may have blocked it: install the newest version of the app, then try again.');
    });
    const starter = await writeStarter(plan.folder, { model: modelById(plan.model).files[0].name, vision: plan.vision ? picture.name : null, threads, loadMode, port: Number(new URL(connection.url()).port) });
    await writeChosen(dataDir, { starter, model: plan.model, vision: plan.vision });
    // For the uninstaller, which asks whether the model goes too.
    await fs.writeFile(win.join(dataDir, 'model-folder.txt'), `\ufeff${plan.folder}`);
    await connection.reload();
  }

  async function startAndAsk() {
    tell({ stage: 'start', startedAt: now() });
    const started = await connection.start();
    if (!started.ok) throw new Error(started.reason);
    for (const begin = now(); ;) {
      if (stop.signal.aborted) throw STOPPED;
      if (await connection.health() === 'ready') break;
      const failure = await connection.lastFailure();
      if (failure) throw new Error(`Qwen4 did not start. ${failure}`);
      if (now() - begin > START_LIMIT_MS) throw new Error('Qwen4 did not start within 15 minutes. His window may say why.');
      await new Promise((r) => setTimeout(r, pollMs));
    }
    tell({ stage: 'test' });
    const answer = await connection.ask(stop.signal);
    if (stop.signal.aborted) throw STOPPED;
    if (!answer.ok) throw new Error(`Qwen4 started, but did not answer. ${answer.reason}`);
  }

  // Runs every stage that is not done yet; from 'switch' when the person said so.
  async function run({ switchNow = false } = {}) {
    const { plan } = job;
    stop = new AbortController();
    samples = [];
    keepAwake(true);
    tell({ state: 'running', reason: null, phase: null });
    try {
      await savePlan(false);
      const problem = await folderProblem(plan.folder);
      if (problem) throw new Error(problem);
      const other = await connection.health() !== 'offline';
      if (!switchNow) await getAll(plan);
      if (other && !switchNow) {
        tell({ stage: 'switch', state: 'waiting', phase: null, speed: null, left: null });
        return;
      }
      if (other) {
        if (connection.tasksRunning()) throw new Error('A task is running. Stop it or wait until it is done, then switch.');
        tell({ stage: 'switch' });
        const stopped = await connection.stop();
        if (!stopped.ok) throw new Error(stopped.reason);
        for (let i = 0; i < 60 && await connection.health() !== 'offline'; i++) await new Promise((r) => setTimeout(r, pollMs));
      }
      await unpack(plan);
      await connect(plan);
      await startAndAsk();
      await fs.rm(jobFile, { force: true });
      tell({ stage: 'done', state: 'done' });
      emit({ type: 'state' });
    } catch (err) {
      if (err === STOPPED) {
        await savePlan(true).catch(() => {});
        tell({ state: 'paused', phase: null, speed: null, left: null });
      } else {
        tell({ state: 'failed', reason: err && err.message ? err.message : String(err), phase: null, speed: null, left: null });
      }
    } finally {
      keepAwake(false);
    }
  }

  const launch = (options) => { running = run(options).finally(() => { running = null; }); return { ok: true, job: view() }; };

  async function roomProblem(plan) {
    const needed = await missingBytes(plan.folder, 'models', filesOf(plan))
      + (await runtimeReady(plan.folder, plan.runtime) ? 0 : await missingBytes(plan.folder, 'downloads', runtimes[plan.runtime].files));
    const free = await freeSpace(plan.folder);
    if (free === null || needed === 0 || free >= needed + SPARE) return { needed, free, problem: null };
    const gb = (n) => Math.ceil(n / 1e9);
    return { needed, free, problem: `There is not enough room: ${gb(needed + SPARE)} GB are needed and ${gb(free)} GB are free. Choose a folder on another disk.` };
  }

  // ---------------------------------------------------------------- actions

  const actions = {
    // What is connected and what is going on: quick, for the top bar and Settings.
    async current() {
      const chosen = await readChosen(dataDir);
      const model = chosen && modelById(chosen.model);
      return { ok: true, needed: connection.needsModel(), chosen, title: model ? model.title : null, job: view() };
    },
    // Everything the page shows before a job: the PC, the models, the folder.
    async info({ folder } = {}) {
      const about = await pcInfo();
      const chosen = await readChosen(dataDir);
      const place = folder || (job && job.plan.folder) || (chosen && chosen.model ? chosen.folder : null) || await suggestFolder(env);
      const models = [];
      for (const m of MODEL_LIST) models.push({ id: m.id, title: m.title, about: m.about, size: totalSize(m.files), missing: await missingBytes(place, 'models', m.files) });
      return {
        ok: true, needed: connection.needsModel(), pc: about, chosen, folder: place, free: await freeSpace(place), models,
        vision: { size: picture.size, missing: await missingBytes(place, 'models', [picture]) },
        runtime: { size: totalSize(runtimes[about.runtime].files), missing: await runtimeReady(place, about.runtime) ? 0 : totalSize(runtimes[about.runtime].files) },
        job: view(),
      };
    },
    async pickFolder() {
      const picked = await pickFolder();
      if (!picked) return { ok: true, folder: null };
      return { ok: true, folder: await settleFolder(win.normalize(picked.path)) };
    },
    // A folder with a Start Qwen4.bat in it: nothing is downloaded.
    async useExisting() {
      const picked = await pickFolder();
      if (!picked) return { ok: true, used: false };
      const starter = win.join(picked.path, STARTER_NAME);
      if (!(await fs.stat(starter).then((s) => s.isFile(), () => false))) return { ok: false, reason: `There is no "${STARTER_NAME}" in that folder.` };
      await writeChosen(dataDir, { starter });
      await connection.reload();
      emit({ type: 'state' });
      return { ok: true, used: true };
    },
    async start({ model, vision, folder }) {
      if (running || (job && job.state === 'waiting')) return { ok: false, reason: 'A setup is already going on.' };
      if (!modelById(model)) return { ok: false, reason: 'Choose a model first.' };
      const problem = await folderProblem(folder);
      if (problem) return { ok: false, reason: problem };
      const plan = { model, vision: vision === true, folder, runtime: (await pcInfo()).runtime };
      const room = await roomProblem(plan);
      if (room.problem) return { ok: false, reason: room.problem };
      job = { plan, stage: 'files', state: 'running', done: 0, total: 0, speed: null, left: null, reason: null };
      return launch();
    },
    async pause() {
      if (!running || !stop) return { ok: false, reason: 'Nothing is being set up.' };
      stop.abort();
      await running;
      return { ok: true, job: view() };
    },
    async resume() {
      if (running) return { ok: true, job: view() };
      if (!job || job.state === 'done') return { ok: false, reason: 'There is nothing to continue.' };
      return launch();
    },
    async switchNow() {
      if (!job || job.state !== 'waiting') return { ok: false, reason: 'There is nothing to switch to yet.' };
      if (connection.tasksRunning()) return { ok: false, reason: 'A task is running. Stop it or wait until it is done, then switch.' };
      return launch({ switchNow: true });
    },
    // Stops Qwen4 and starts him again, for a new setting or when he acts up.
    async restart() {
      if (running) return { ok: false, reason: 'A setup is going on.' };
      if (connection.tasksRunning()) return { ok: false, reason: 'A task is running. Stop it or wait until it is done.' };
      if (await connection.health() !== 'offline') {
        const stopped = await connection.stop();
        if (!stopped.ok) return stopped;
        for (let i = 0; i < 30 && await connection.health() !== 'offline'; i++) await new Promise((r) => setTimeout(r, pollMs));
      }
      const started = await connection.start();
      if (started.ok) emit({ type: 'state' });
      return started;
    },
    // Back to the choice. Downloaded parts stay: choosing the same again goes on with them.
    async cancel() {
      if (running) await actions.pause();
      job = null;
      await fs.rm(jobFile, { force: true });
      emit({ type: 'setup', job: null });
      return { ok: true };
    },
  };

  // A job from before the app was closed goes on, unless the person paused it.
  try {
    const saved = JSON.parse(await fs.readFile(jobFile, 'utf8'));
    if (modelById(saved.model) && runtimes[saved.runtime] && win.isAbsolute(saved.folder)) {
      const { paused, ...plan } = saved;
      const total = totalSize(filesOf(plan));
      job = { plan, stage: 'files', state: 'paused', done: total - await missingBytes(plan.folder, 'models', filesOf(plan)), total, speed: null, left: null, reason: null };
      if (!paused) launch();
    }
  } catch {
    // No unfinished job.
  }

  return { actions, isBusy: () => running !== null, whenIdle: () => running || Promise.resolve() };
}
