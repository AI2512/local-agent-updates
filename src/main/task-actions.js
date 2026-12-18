// task-actions.js — what the window and the phone can do with a task: create,
// open, write to it, continue, stop, rename, delete, and its place in line
// (moved out of controller.js).
//
// A message always arrives somewhere: in the running task it waits for the next
// step (inbox.js), next to another running task it gets in line (queue.js), and
// otherwise it starts the run.

import { EFFORTS } from '../core/thinking.js';
import { callsFrom, personIndex, rewound, textAndImages } from '../core/rewind.js';
import { titleOf } from '../core/tasks.js';
import { userContent } from './inbox.js';

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

const NO_ID = { ok: false, reason: 'No task id was given.' };

export function createTaskActions({ tasks, folders, changes, taskRunner, approvals, autoContinue, queue, emit }) {
  const imagesOf = (options) => (options && Array.isArray(options.images) ? options.images : []);

  // Starts the run, or puts the message in line when another task is running. The
  // run takes its place before anything is awaited, so a Stop right after finds it.
  async function startOrWait(taskId, text, options) {
    if (!queue.get(taskId)) {
      const started = await taskRunner.startRun(taskId, 'send', text, options);
      if (started.ok || !started.busy) return started;
      const known = await tasks.load(taskId);
      return known.ok ? { ok: true, taskId, queued: await queue.add(taskId, text, options) } : known;
    }
    // It waits in line already: the message joins it, and when nothing runs it goes first.
    const queued = await queue.add(taskId, text, options);
    if (taskRunner.running.size > 0) return { ok: true, taskId, queued };
    await queue.toFront(taskId);
    await queue.go();
    return taskRunner.running.has(taskId) ? { ok: true, taskId } : { ok: true, taskId, queued: 1 };
  }

  // Creates the task and starts it with this first message; options carries
  // the thinking depth and the images the person attached. When the start is
  // refused, the task is removed again, so no empty task is left behind and
  // the window keeps the person's text in the box.
  async function createTask(folderId, text, options = {}) {
    if (!isText(folderId)) return { ok: false, reason: 'No folder id was given.' };
    if (!isText(text)) return { ok: false, reason: 'The first message is empty. Describe the task.' };
    if (!folders.get(folderId)) return { ok: false, reason: `No allowed folder with the id ${folderId} exists.` };
    const result = await tasks.create(folderId, text);
    if (!result.ok) return result;
    emit({ type: 'state' });
    const started = await startOrWait(result.task.id, text, options);
    if (started.ok) return { ok: true, taskId: result.task.id, ...(started.queued ? { queued: started.queued } : {}) };
    await tasks.remove(result.task.id);
    emit({ type: 'state' });
    return { ok: false, reason: started.reason };
  }

  // The messages that are written but not read yet.
  function waitingOf(id) {
    const entry = taskRunner.running.get(id);
    if (entry) return entry.inbox.list();
    const queued = queue.get(id);
    if (!queued) return [];
    return [{ text: queued.text, images: imagesOf(queued.options) }, ...queued.more].map((m, i) => ({ id: `line-${i}`, ...m }));
  }

  // light: without the conversation, for a window that has it already and only wants
  // the changes. It asks after every step, and a long conversation is over a megabyte.
  async function openTask(id, { light = false } = {}) {
    if (!isText(id)) return NO_ID;
    const result = light === true ? await tasks.info(id) : await tasks.load(id);
    if (!result.ok) return result;
    // The window shows the conversation and the changes panel from this one
    // answer, so the task's changes come with it.
    return { ok: true, task: result.task, changes: changes.list(result.task.id), waiting: waitingOf(id) };
  }

  async function removeTask(id) {
    if (!isText(id)) return NO_ID;
    autoContinue.cancel(id);
    await queue.remove(id);
    await taskRunner.stopRunning(id);
    const result = await tasks.remove(id);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  async function renameTask(id, title) {
    if (!isText(id)) return NO_ID;
    const result = await tasks.rename(id, title);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  async function send(taskId, text, options = {}) {
    if (!isText(taskId)) return NO_ID;
    if (!isText(text)) return { ok: false, reason: 'The message is empty. Write what the agent should do.' };
    const entry = taskRunner.running.get(taskId);
    if (entry && entry.inbox.add(text, imagesOf(options))) return { ok: true, taskId, waiting: true };
    return startOrWait(taskId, text, options);
  }

  // The thinking depth of a task (thinking.js), saved with it.
  async function setEffort(taskId, effort) {
    if (!isText(taskId)) return NO_ID;
    if (!EFFORTS.includes(effort)) {
      return { ok: false, reason: 'The thinking depth is "low", "high", "xhigh" or "auto".' };
    }
    const loaded = await tasks.load(taskId);
    if (!loaded.ok) return loaded;
    const data = loaded.task.data && typeof loaded.task.data === 'object' ? loaded.task.data : {};
    await tasks.save(taskId, { ...data, effort });
    // A run in progress keeps this depth too, so its saves do not overwrite it.
    taskRunner.setRunEffort(taskId, effort);
    emit({ type: 'state' });
    return { ok: true, effort };
  }

  async function resume(taskId) {
    if (!isText(taskId)) return NO_ID;
    return taskRunner.startRun(taskId, 'resume', undefined);
  }

  async function stop(taskId) {
    if (!isText(taskId)) return NO_ID;
    approvals.forgetCommands(taskId); // Stop also ends "Allow all commands in this task".
    const entry = taskRunner.running.get(taskId);
    if (!entry && autoContinue.cancel(taskId)) return { ok: true };
    if (!entry && queue.get(taskId)) return leaveLine(taskId);
    if (!entry) return { ok: false, reason: `The task ${taskId} is not running.` };
    entry.controller.abort();
    // The task is fully stopped, its commands included, before this answers.
    if (entry.done) {
      try {
        await entry.done;
      } catch {
        // A bug in the loop is reported by the task itself.
      }
    }
    return { ok: true };
  }

  // Back to before the person's message number n (from 0): it and everything after
  // it leave the chat, and with `files` the changes made since then are undone. A
  // run stops first. `text` is what the window shows there, so a chat that went on
  // in between is never cut at the wrong place. `newText` comes with an edited
  // message; the window sends it as the next one.
  async function rewind(taskId, n, { files = false, text = null, newText = null } = {}) {
    if (!isText(taskId)) return NO_ID;
    if (queue.get(taskId)) return { ok: false, reason: 'This task waits in line. Take it out of the line first.' };
    autoContinue.cancel(taskId);
    await taskRunner.stopRunning(taskId);
    const loaded = await tasks.load(taskId);
    if (!loaded.ok) return loaded;
    const { task } = loaded;
    const messages = task.data && Array.isArray(task.data.messages) ? task.data.messages : [];
    const index = personIndex(messages, n);
    const message = index < 0 ? null : textAndImages(messages[index]);
    if (message === null || (text !== null && message.text !== text)) return { ok: false, reason: 'The chat has changed in the meantime. Open the task again and try once more.' };

    // Changes from before version 1.1 do not say which call made them. Back at the
    // first message they are all after it; further down they stay, and the window says so.
    const calls = callsFrom(messages, index);
    const after = (c) => index === 0 || calls.has(c.callId);
    const unknown = index === 0 ? 0 : changes.list(taskId).filter((c) => c.status === 'applied' && !c.callId).length;
    const undone = files === true ? await changes.undoTask(taskId, after) : { undone: [], failed: [] };
    await tasks.save(taskId, rewound(task.data, index));
    if (n === 0 && isText(newText) && task.title === titleOf(message.text)) await tasks.rename(taskId, newText);
    emit({ type: 'rewound', taskId });
    emit({ type: 'state' });
    return { ok: true, text: message.text, images: message.images, undone: undone.undone.length, failed: undone.failed, unknown };
  }

  // ---------------------------------------------------------------- the line

  // Out of the line. What was written stays in the conversation, so "Continue"
  // or the next message goes on from it.
  async function leaveLine(taskId) {
    const entry = await queue.remove(taskId);
    if (!entry) return { ok: false, reason: 'This task does not wait in line.' };
    const loaded = await tasks.load(taskId);
    if (loaded.ok) {
      const data = loaded.task.data && typeof loaded.task.data === 'object' ? loaded.task.data : {};
      const written = [{ text: entry.text, images: imagesOf(entry.options) }, ...entry.more].map((m) => ({ role: 'user', content: userContent(m.text, m.images) }));
      await tasks.save(taskId, { ...data, messages: [...(Array.isArray(data.messages) ? data.messages : []), ...written], status: 'stopped' });
    }
    emit({ type: 'state' });
    return { ok: true, left: true };
  }

  async function frontOfLine(taskId) {
    return await queue.toFront(taskId) ? { ok: true } : { ok: false, reason: 'This task does not wait in line.' };
  }

  async function startLine() {
    if (taskRunner.running.size > 0) return { ok: false, reason: 'A task is running. The next one starts when it is done.' };
    if (queue.list().length === 0) return { ok: false, reason: 'No task waits in line.' };
    await queue.go();
    return { ok: true };
  }

  return { searchTasks: (words) => tasks.search(words), createTask, openTask, removeTask, renameTask, send, setEffort, resume, stop, rewind, leaveLine, frontOfLine, startLine };
}
