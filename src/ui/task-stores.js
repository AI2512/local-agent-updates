// task-stores.js — one conversation store per task, so a task's events show
// up only in that task.
//
// While task A runs and task B is open, A's streamed text, tool lines and
// approval cards must not appear inside B. Every event carries the taskId of
// its task, and the manager sends it to that task's store — whether or not
// that task is the one on screen. A store is built the first time its task is
// seen, opened or running, and seeded from the saved messages; events that
// arrive before the seeding finishes are kept and applied after it.
//
// Going back to a task shows its store as it is: the live state, including an
// approval card that still waits for the person.

import { createConversation } from './conversation.js';
import { createActivity } from './activity.js';

export function createStoreManager({ openTask }) {
  const stores = new Map();
  let seq = 0;
  let active = null;

  function newEntry(taskId) {
    seq += 1;
    const entry = { id: seq, taskId, store: createConversation(), activity: createActivity(), seeded: false, pending: [] };
    if (taskId === null) {
      entry.seeded = true;
      entry.ready = Promise.resolve(null);
      entry.store.loadTask(null, []);
    } else {
      entry.ready = seed(entry);
    }
    return entry;
  }

  // Reads a task's conversation. Events that come meanwhile wait.
  async function seed(entry) {
    let loaded = null;
    try {
      loaded = await openTask(entry.taskId);
    } catch {
      loaded = null;
    }
    // The store may already be seeded — a task created from the message
    // box seeds it with the first message right away, and the saved data
    // says the same. Reloading then would only flicker the conversation.
    if (!entry.seeded && loaded && loaded.ok) {
      entry.store.loadTask(loaded.task, loaded.changes);
      entry.store.setWaiting(loaded.waiting);
    }
    entry.seeded = true;
    const pending = entry.pending;
    entry.pending = [];
    for (const ev of pending) entry.store.apply(ev);
    return loaded;
  }

  // The chat was cut (rewind-view.js): it is read again. → what was read, or null
  function reload(taskId) {
    const entry = stores.get(taskId);
    if (!entry) return Promise.resolve(null);
    entry.seeded = false;
    entry.activity = createActivity();
    entry.ready = seed(entry);
    return entry.ready;
  }

  function ensureStore(taskId) {
    let entry = stores.get(taskId);
    if (!entry) {
      entry = newEntry(taskId);
      stores.set(taskId, entry);
    }
    return entry;
  }

  // The entry on screen: a task's store, or a fresh empty one for the folder
  // view.
  function showFolder() {
    seq += 1;
    active = {
      id: seq, taskId: null, store: createConversation(), activity: createActivity(),
      seeded: true, pending: [], ready: Promise.resolve(null),
    };
    active.store.loadTask(null, []);
    return active;
  }

  function showTask(taskId) {
    const entry = ensureStore(taskId);
    active = entry;
    return entry;
  }

  // Seed the shown store from the saved data, the way the message box does
  // right after a task is created or a message is sent. The entry counts as
  // seeded, so the opening load does not reload over it.
  function seedActive(task, changes, waiting = []) {
    active.store.loadTask(task, changes);
    active.store.setWaiting(waiting);
    active.seeded = true;
  }

  // Where an event goes: its task's store when it belongs to another task,
  // the shown store otherwise. Unseeded stores keep the events until their
  // seeding finishes.
  function apply(event) {
    const tid = event && typeof event.taskId === 'string' ? event.taskId : null;
    const entry = tid !== null && tid !== active.taskId ? ensureStore(tid) : active;
    entry.activity.apply(event);
    if (entry.seeded) entry.store.apply(event);
    else entry.pending.push(event);
    return entry;
  }

  // Stores of tasks that no longer exist are dropped, so a removed task does
  // not keep its conversation in memory.
  function forget(taskIds) {
    for (const tid of [...stores.keys()]) {
      if (!taskIds.has(tid) && stores.get(tid) !== active) stores.delete(tid);
    }
  }

  return { ensureStore, showFolder, showTask, seedActive, reload, apply, forget, activeEntry: () => active };
}