// controller.js — everything main.js does that does not need Electron.
//
// It opens the folders, tasks and changes, loads the settings, wires the model,
// the context, the tool runner and the agent for each task, and answers the
// actions the window sends. It never imports Electron: the folder picker, the
// spawn, the fetch and the execFile all come in as parameters, so the whole
// controller runs in a test.
//
// One task runs at a time, because the model handles one request at a time.
// createTask, send and resume answer as soon as the run has started; the run
// goes on in the background and its progress and its end reach the window as
// events. Approvals wait here: askPerson hands a request to the window and
// decide() answers it. Removing a folder, or setting one to read, stops a
// running task in that folder first. The task is saved after every step, so a
// crash or a restart can continue it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSettings } from '../core/settings.js';
import { openFolders } from '../core/folders.js';
import { openTasks } from '../core/tasks.js';
import { openChanges } from '../core/changes.js';
import { createModel } from '../core/model.js';
import { createRunner } from '../core/runner.js';
import { createGitKeyReader } from '../core/commands.js';
import { createApprovalCenter } from './approvals.js';
import { createTaskRunner } from './task-run.js';
import { openPreferences } from '../core/preferences.js';
import { counted, openUsage } from '../core/usage.js';
import { openTodos } from '../core/todos.js';
import { speedEnv, startModelWith } from './model-starter.js';
import { createFolderActions } from './folder-actions.js';
import { createTaskActions } from './task-actions.js';
import { createQueue } from './queue.js';
import { createAutoContinue } from './auto-continue.js';
import { lastModelStart } from './model-log.js';
import { findGit, readChosen } from './setup/chosen.js';

const win = path.win32;

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function createController({
  dataDir,
  settingsFile,
  protectedPaths = [],
  homeDir = null,
  spawn,
  killTree,
  makeTempDir,
  removeTempDir,
  fetch,
  execFile,
  baseEnv = process.env,
  pickFolder = null,
  browserName = () => null, // what the person's own browser is called (browser-name.js)
  now = () => new Date(),
  readGuard = null, // Full access reads through this guard (blocked.js); null turns it off.
  extensions = [], // Web and computer tools: modules that add tools when their switch is on.
  folderLock = null, // Commands at Low integrity (folder-lock.js); null runs them as before.
}) {
  const folders = await openFolders({ dataDir, protectedPaths, homeDir });
  const tasks = await openTasks({ dataDir });
  const changes = await openChanges({ dataDir });
  const preferences = await openPreferences({ dataDir });
  // The home screen: the days and tokens (usage.js) and the to-do list (todos.js).
  const usage = await openUsage({ dataDir, now });
  const todos = await openTodos({ dataDir });
  setImmediate(() => usage.guessPast(tasks.all()));
  const runner = createRunner({ spawn, killTree, makeTempDir, removeTempDir });
  const emptyDir = win.join(dataDir, 'empty');
  // The empty folder the locked commands may write to exists from the start.
  await fs.mkdir(emptyDir, { recursive: true });

  // ---------------------------------------------------------------- settings

  let settingsState = { ok: false, settings: null, reason: 'The settings have not been loaded yet.' };
  let model = null;

  async function loadConfig() {
    const chosen = await readChosen(dataDir);
    const result = await loadSettings(settingsFile, { chosenStarter: chosen ? chosen.starter : null, findGit: () => findGit(baseEnv) });
    if (result.ok) {
      settingsState = { ok: true, settings: result.settings, reason: null, needsModel: result.needsModel };
      model = counted(createModel({ baseUrl: result.settings.modelUrl, fetch }), usage);
    } else {
      settingsState = { ok: false, settings: null, reason: result.reason };
      model = null;
    }
  }
  await loadConfig();

  // The git path is only known once the settings are loaded, so the reader is built per call.
  const readGitKeys = async (root) => createGitKeyReader({
    gitPath: settingsState.settings ? settingsState.settings.gitPath : '',
    execFile,
    baseEnv,
  })(root);

  // ---------------------------------------------------------------- events

  const listeners = new Set();

  function emit(event) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // A broken listener must not stop the agent.
      }
    }
  }

  function onEvent(callback) {
    if (typeof callback !== 'function') return () => {};
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
    };
  }

  // ---------------------------------------------------------------- approvals

  const approvals = createApprovalCenter({ changes, emit });

  // ---------------------------------------------------------------- running

  // One task runs at a time; see the file header.
  const taskRunner = createTaskRunner({
    tasks,
    folders,
    changes,
    runner,
    emptyDir,
    baseEnv,
    approvals,
    emit,
    now,
    getModel: () => model,
    getSettings: () => settingsState,
    readGitKeys,
    getPreferences: () => preferences.get(),
    readGuard,
    extensions,
    folderLock,
  });

  // A task that lost the model goes on by itself when the model is back.
  const autoContinue = createAutoContinue({
    health: async () => (model ? model.health() : 'offline'),
    enabled: () => preferences.get().commandsWithoutAsking === true,
    resume: (id) => taskRunner.startRun(id, 'resume', undefined),
    emit,
  });
  onEvent(autoContinue.onEvent);

  // A message sent while another task runs waits in line (queue.js).
  const queue = await createQueue({
    dataDir, emit,
    start: (entry) => taskRunner.startRun(entry.taskId, 'send', entry.text, { ...entry.options, more: entry.more }),
    isBusy: () => taskRunner.running.size > 0 || autoContinue.waitingFor() !== null,
    isReady: async () => Boolean(model) && (await model.health()) === 'ready',
  });
  onEvent(queue.onEvent);
  const taskActions = createTaskActions({ tasks, folders, changes, taskRunner, approvals, autoContinue, queue, emit });

  // ---------------------------------------------------------------- actions

  // The Settings switches; each change is announced to the window and the phone.
  async function setPreferences(patch) {
    const result = await preferences.set(patch);
    if (result.ok) emit({ type: 'preferences', preferences: result.preferences });
    return result;
  }

  async function getState() {
    let modelStatus = 'offline';
    if (model) {
      try {
        modelStatus = await model.health();
      } catch {
        modelStatus = 'offline';
      }
    }
    // A folder can vanish from disk; the window names it and offers to remove it.
    const listed = folders.list();
    const checked = [];
    for (const folder of listed) {
      let missing = false;
      try {
        const stat = await fs.stat(folder.path);
        missing = !stat.isDirectory();
      } catch {
        missing = true;
      }
      checked.push({ ...folder, missing });
    }
    return {
      folders: checked,
      tasks: tasks.list(),
      model: modelStatus,
      // How its last start went, while it is not running.
      modelStart: modelStatus === 'ready' || !settingsState.ok ? null : await lastModelStart(settingsState.settings.modelStarter),
      settings: settingsState.ok ? { ok: true } : { ok: false, reason: settingsState.reason },
      needsModel: settingsState.needsModel === true && modelStatus === 'offline', // "Set up Qwen" opens
      running: [...taskRunner.running.keys()],
      queue: queue.list(),
      queuePaused: queue.isPaused(),
      approvals: approvals.list(),
      folderLock: folderLock ? folderLock.status() : null,
      commandsAllowed: approvals.commandTasks(),
      continuing: autoContinue.waitingFor(),
      preferences: preferences.get(),
      browserName: browserName(),
    };
  }

  async function undoChange(id) {
    if (!isText(id)) return { ok: false, reason: 'No change id was given.' };
    const result = await changes.undo(id);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  async function undoTask(taskId) {
    if (!isText(taskId)) return { ok: false, reason: 'No task id was given.' };
    const result = await changes.undoTask(taskId);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  async function startModel() {
    return startModelWith({ settingsState, baseEnv, spawn, extraEnv: speedEnv(preferences.get()) });
  }

  return {
    getState,
    runningTaskIds: () => [...taskRunner.running.keys()],
    ...createFolderActions({ folders, taskRunner, emit, pickFolder }),
    ...taskActions,
    decide: approvals.decide,
    undoChange,
    undoTask,
    startModel,
    setPreferences,
    getPreferences: () => preferences.get(),
    home: {
      summary: async () => ({ ok: true, usage: usage.summary(), todos: todos.list() }),
      addTodo: todos.add,
      checkTodo: todos.check,
      removeTodo: todos.remove,
      clearDone: todos.clearDone,
    },
    saveUsage: usage.flush, // before the app closes
    canSee: async () => (model ? model.vision() : true),
    // What "Set up Qwen" (setup/setup.js) needs from here.
    modelConnection: {
      reload: loadConfig,
      health: async () => (model ? model.health() : 'offline'),
      start: startModel,
      url: () => (settingsState.ok ? settingsState.settings.modelUrl : null),
      lastFailure: async () => ((settingsState.ok && await lastModelStart(settingsState.settings.modelStarter)) || {}).failure || null,
      ask: (signal) => model.chat({ messages: [{ role: 'user', content: 'Answer with one word: ready' }], effort: 'low', thinkingLimit: 200, signal }),
      tasksRunning: () => taskRunner.running.size > 0,
      needsModel: () => settingsState.needsModel === true,
    },
    announce: emit, // other parts of the app send their events through the same channel
    onEvent,
  };
}