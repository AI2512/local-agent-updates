// task-run.js — starting and stopping a task's run.
//
// createTaskRunner owns the one-task-at-a-time rule: startRun takes the slot
// before any await, builds the task (prompt, tools, context, tool runner,
// agent), runs it in the background and saves after every step. stopRunning
// and stopRunningInFolder abort and wait for the run to end, commands
// included. The model and the settings come in as getters, because the
// settings load once and the model is built from them.
//
// Every event a run produces carries the taskId of its task, so the window
// can show each task's conversation on its own even while another task runs.
//
// A save that fails (the antivirus or the indexer holding a file) is tried
// again; if it still fails, the run ends with a task-end that says the task
// could not be saved, and the task is saved as "error" so it is not left
// running on disk.

import { createAgent } from '../core/agent.js';
import { EFFORTS } from '../core/thinking.js';
import { createContext } from '../core/context.js';
import { createToolRunner } from '../core/tools.js';
import { collectExtras } from './task-extras.js';
import { lockFor } from './folder-lock.js';
import { createInbox, userContent } from './inbox.js';
import { classifyCommand, syntaxCommand } from '../core/commands.js';
import { loadProjectNotes, buildSystemPrompt, toolDefinitions } from '../core/prompt.js';

const LIMIT = 65536;
const DEFAULT_EFFORT = 'xhigh';

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function createTaskRunner({
  tasks,
  folders,
  changes,
  runner,
  emptyDir,
  baseEnv,
  approvals,
  emit,
  now,
  getModel,
  getSettings,
  readGitKeys,
  getPreferences = () => ({}),
  readGuard = null,
  extensions = [], // The web and computer tools (task-extras.js).
  folderLock = null, // Commands at Low integrity (folder-lock.js).
}) {
  const running = new Map();

  async function stopRunning(taskId) {
    const entry = running.get(taskId);
    if (!entry) return;
    entry.controller.abort();
    // The task is fully stopped, its commands included, before this answers.
    await entry.done;
  }

  async function stopRunningInFolder(folderId) {
    const entries = [...running.values()].filter((entry) => entry.folderId === folderId);
    for (const entry of entries) entry.controller.abort();
    for (const entry of entries) await entry.done;
  }

  async function buildTask(task, onEvent) {
    const folder = folders.get(task.folderId);
    if (!folder) {
      return { ok: false, reason: 'The folder of this task is no longer allowed, so the task cannot run.' };
    }
    const root = folder.path;
    const projectNotes = await loadProjectNotes(root);
    const prefs = getPreferences() || {};
    const fullAccess = Boolean(prefs.fullAccess && readGuard);
    const extras = collectExtras({ extensions, prefs, task, folder, approvals });
    const lock = await lockFor({ folderLock, folder, taskId: task.id, approvals, getPreferences, baseEnv });
    const systemPrompt = buildSystemPrompt({
      folderName: folder.name,
      access: folder.access,
      projectNotes,
      today: now().toISOString().slice(0, 10),
      fullAccess,
      extraRules: [...extras.rules, lock.rule],
    });
    const tools = toolDefinitions({ access: folder.access, fullAccess, extra: extras.definitions });
    const extraTools = extras.tools;
    // The memory limit is the server's real context size; anything missing or
    // out of range falls back to 65,536. The reserve is 3/16 of it: room for a long think plus a whole file.
    let limit = LIMIT;
    const model = getModel();
    if (model && typeof model.memoryLimit === 'function') {
      try {
        limit = await model.memoryLimit();
      } catch {
        limit = LIMIT;
      }
    }
    const context = createContext({
      model,
      limit,
      reserve: Math.floor((limit * 3) / 16),
      saved: task.data && task.data.context ? task.data.context : null,
      fixedText: systemPrompt + JSON.stringify(tools),
      onEvent: (event) => { if (event.type === 'activity') onEvent(event); },
    });
    const state = getSettings();
    const settings = state && state.settings ? state.settings : {};
    const runTool = createToolRunner({
      folder,
      taskId: task.id,
      changes,
      runner,
      classify: (command) => classifyCommand({ command, root, folder, settings, emptyDir, baseEnv, readGitKeys }),
      checkSyntax: (p) => syntaxCommand({ path: p, root, settings, baseEnv }),
      baseEnv,
      askPerson: (request) => approvals.askPerson(task.id, request),
      isAcceptAll: () => approvals.isAcceptAll(task.id),
      ...lock.options,
      onEvent,
      readGuard: fullAccess ? readGuard : null,
      extraTools,
    });
    return { ok: true, folder, root, systemPrompt, tools, context, runTool, noStepLimit: lock.noStepLimit };
  }

  // Starts a run and answers as soon as it has started. The run goes on in the
  // background; its progress and its end reach the window as events.
  // options carries the thinking depth (thinking.js) and the
  // images the person attached (data URLs).
  async function startRun(taskId, mode, text, options = {}) {
    if (!isText(taskId)) return { ok: false, reason: 'No task id was given.' };
    if (mode === 'send' && !isText(text)) {
      return { ok: false, reason: 'The message is empty. Write what the agent should do.' };
    }
    // The slot is taken before any await, so two calls that arrive at the same
    // moment cannot both pass the one-task-at-a-time check.
    if (running.has(taskId)) return { ok: false, reason: 'This task is already running.' };
    if (running.size > 0) {
      const other = [...running.values()][0];
      return {
        ok: false,
        busy: true, // it can wait in line (queue.js)
        reason: `The task "${other.title}" is running, and the model handles one request at a time. Stop it or wait for it to finish.`,
      };
    }

    const controller = new AbortController();
    // The done promise exists before the first await, so a stop that arrives
    // while the run is still being set up waits for the task to end too.
    let finishRun;
    const done = new Promise((resolve) => { finishRun = resolve; });
    // The inbox takes what the person writes while the run goes on, from the first moment.
    const entry = { title: '', folderId: null, controller, done, inbox: createInbox({ emit: (event) => emit({ taskId, ...event }) }) };
    running.set(taskId, entry);

    // How many changes this run saved: the review before finishing only
    // happens when at least one was.
    let savedChanges = 0;
    // Every event of the run carries the task's id, so the window shows each
    // task's conversation on its own.
    const runEmit = (event) => {
      if (event && event.type === 'change-saved') savedChanges++;
      emit({ taskId, ...event });
    };

    const setup = (async () => {
      const loaded = await tasks.load(taskId);
      if (!loaded.ok) return loaded;
      const task = loaded.task;
      entry.title = task.title;
      entry.folderId = task.folderId;
      const settingsState = getSettings();
      if (!settingsState || !settingsState.ok) {
        return { ok: false, reason: settingsState ? settingsState.reason : 'The settings have not been loaded yet.' };
      }
      return { ok: true, task, built: await buildTask(task, runEmit) };
    })();
    const prepared = await setup;
    if (!prepared.ok) {
      running.delete(taskId);
      finishRun();
      return prepared;
    }
    if (!prepared.built.ok) {
      running.delete(taskId);
      finishRun();
      return prepared.built;
    }

    const task = prepared.task;
    const built = prepared.built;
    let liveMessages = Array.isArray(task.data && task.data.messages) ? task.data.messages : [];
    let liveNotes = task.data && typeof task.data.notes === 'string' && task.data.notes !== ''
      ? task.data.notes
      : null;
    let liveImages = Array.isArray(task.data && task.data.images) ? task.data.images : [];
    const saveData = (status) => tasks.save(taskId, {
      messages: [...liveMessages],
      notes: liveNotes,
      effort: entry.effort,
      images: liveImages,
      context: built.context.toJSON(),
      status,
    });

    // A save can fail while the antivirus or the search indexer holds a file.
    // It is tried again; if it still fails, the run ends with a task-end that
    // says so, and the task is saved as "error" so it is not left running.
    let saveFailed = null;
    async function persist(status) {
      try {
        await saveData(status);
        return true;
      } catch (err) {
        const why = err && err.message ? err.message : String(err);
        try {
          await saveData(status);
          return true;
        } catch {
          saveFailed = why;
          return false;
        }
      }
    }

    // The thinking depth: what this run was started with, else what the task
    // was saved with, else Deep. It lives on the entry, because the person can
    // pick a new depth while the run is going and the saves must keep it.
    const wanted = options && typeof options.effort === 'string' ? options.effort : '';
    const computed = EFFORTS.includes(wanted) ? wanted
      : task.data && EFFORTS.includes(task.data.effort) ? task.data.effort
        : DEFAULT_EFFORT;
    // A depth chosen while the run was still being set up wins: setRunEffort
    // has already put it on the entry, and the task data above was loaded
    // before that choice was saved.
    entry.effort = EFFORTS.includes(entry.effort) ? entry.effort : computed;

    // The images the person attached go as content parts next to the text.
    const content = userContent(text, options && options.images);
    if (mode === 'send' && Array.isArray(content)) liveImages = content.slice(1).map((part) => part.image_url.url);
    for (const m of (options && options.more) || []) entry.inbox.add(m.text, m.images);

    // The task is saved after every step, so a crash can continue it. The
    // context proxy watches the agent's live history: every fit() saves the
    // conversation as it is now, and onResult saves it after every tool
    // result, so a continued task never has a call without its answer.
    const innerRunTool = built.runTool;
    const runTool = async (call) => {
      const result = await innerRunTool(call);
      await persist('running');
      return result;
    };
    const contextProxy = {
      fit: async (messages, options) => {
        liveMessages = messages;
        await persist('running');
        return built.context.fit(messages, options);
      },
      recordUsage: (sent, usage) => built.context.recordUsage(sent, usage),
      toJSON: () => built.context.toJSON(),
    };
    const agent = createAgent({
      taskId,
      model: getModel(),
      runTool,
      systemPrompt: built.systemPrompt,
      tools: built.tools,
      context: contextProxy,
      onEvent: runEmit,
      access: built.folder.access,
      effort: () => entry.effort,
      notes: liveNotes,
      onNotes: (notes) => {
        liveNotes = notes;
        return persist('running');
      },
      getSavedChanges: () => savedChanges,
      review: () => built.folder.review !== false && (getPreferences() || {}).reviewWork !== false, noStepLimit: built.noStepLimit, inbox: entry.inbox,
      onResult: (messages) => {
        liveMessages = messages;
        return persist('running');
      },
    });

    emit({ type: 'task-start', taskId });
    const work = (async () => {
      try {
        const result = mode === 'send'
          ? await agent.send(liveMessages, content, { signal: controller.signal })
          : await agent.resume(liveMessages, { signal: controller.signal });
        // What came too late for him to read stays at the end of the conversation.
        liveMessages = [...result.messages, ...entry.inbox.rest().map((m) => ({ role: 'user', content: m }))];
        const status = result.reason === 'done' ? 'done'
          : result.reason === 'stopped' ? 'stopped'
            : result.reason === 'limit' ? 'limit' : 'error';
        const saved = await persist(status);
        // An error with the model offline is a lost connection, not a plain
        // failure: the window says so and offers Try again.
        let connectionLost = false;
        if (result.reason === 'error') {
          const model = getModel();
          if (model) {
            try {
              connectionLost = (await model.health()) === 'offline';
            } catch {
              connectionLost = false;
            }
          }
        }
        if (!saved) {
          emit({
            type: 'task-end',
            taskId,
            reason: 'error',
            detail: `The task could not be saved: ${saveFailed}`,
            connectionLost,
          });
          return { ok: true, taskId, reason: 'error', detail: `The task could not be saved: ${saveFailed}`, connectionLost };
        }
        emit({ type: 'task-end', taskId, reason: result.reason, detail: result.detail, connectionLost });
        return { ok: true, taskId, reason: result.reason, detail: result.detail, connectionLost };
      } finally {
        running.delete(taskId);
        approvals.cancelTask(taskId);
        finishRun();
      }
    })();
    // The run answers through events and through the done promise, so nobody
    // awaits work itself; a rejection must not become an unhandled one.
    work.catch(() => {});
    return { ok: true, taskId };
  }

  // The person can pick a new thinking depth while a task runs; the run's
  // saves keep it, so the choice survives the run and a restart.
  function setRunEffort(taskId, value) {
    const entry = running.get(taskId);
    if (entry && EFFORTS.includes(value)) entry.effort = value;
  }

  return { running, startRun, stopRunning, stopRunningInFolder, setRunEffort };
}