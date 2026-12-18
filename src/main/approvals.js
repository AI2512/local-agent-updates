// approvals.js — the approvals that wait for the person's answer.
//
// The tool runner asks through askPerson(taskId, request), which registers
// the approval and returns a promise. The promise carries the approvalId as
// a property, and the tool runner puts that id on the single "approval"
// event it sends, so the window answers with the id decide takes.
// decide(approvalId, decision) answers the promise; a stop resolves it as
// not allowed (the tool runner listens for the abort itself). "Accept all in
// this task" is remembered here and passed to the change store, which saves
// this and later changes of the task. "Allow all commands in this task" is
// remembered here too, in memory only: it ends when the person presses Stop
// (forgetCommands) or Nekuro restarts.
//
// The waiting entry is claimed before decide does anything else, so two
// decides for the same approval that arrive at the same moment cannot both
// answer: the second one finds no waiting entry.

import { randomUUID } from 'node:crypto';

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createApprovalCenter({ changes, emit }) {
  const approvals = new Map();
  const acceptAllTasks = new Set();
  const commandTasks = new Set();

  function askPerson(taskId, request) {
    const approvalId = randomUUID();
    const pending = new Promise((resolve) => {
      approvals.set(approvalId, { approvalId, taskId, request, resolve });
    });
    // The tool runner puts this id on the one "approval" event it sends, so
    // the window answers with the id decide takes. The center does not emit
    // its own approval event: one question, one event.
    pending.approvalId = approvalId;
    return pending;
  }

  async function decide(approvalId, decision) {
    if (!isText(approvalId)) return { ok: false, reason: 'No approval id was given.' };
    if (decision !== undefined && decision !== null && !isPlainObject(decision)) {
      return { ok: false, reason: 'The decision must be an object with allowed, note and acceptAll.' };
    }
    const entry = approvals.get(approvalId);
    if (!entry) {
      return { ok: false, reason: `No approval with the id ${approvalId} is waiting for an answer.` };
    }
    // The entry is claimed before any await, so a second decide that arrives
    // at the same moment cannot answer the same approval.
    approvals.delete(approvalId);
    const allowed = decision ? decision.allowed === true : false;
    const note = decision && typeof decision.note === 'string' ? decision.note : '';
    if (allowed && decision.allowAllCommands === true && entry.request.kind === 'command') {
      commandTasks.add(entry.taskId);
    }
    if (allowed && decision.acceptAll === true && entry.request.kind === 'change') {
      acceptAllTasks.add(entry.taskId);
      let result;
      try {
        result = await changes.acceptAll(entry.taskId);
      } catch (error) {
        result = { ok: false, failed: [{ reason: error.message }] };
      }
      if (!result.ok) {
        // The approval goes back to the waiting list, so the person can
        // answer it again instead of losing it. The accept-all choice stays:
        // the person made it, and only this one change failed to save.
        approvals.set(approvalId, entry);
        const first = result.failed && result.failed[0];
        const why = first && first.reason ? first.reason : result.reason;
        return { ok: false, reason: `Accept all failed: ${why || 'the change could not be saved'}` };
      }
    }
    entry.resolve({ allowed, note });
    emit({ type: 'approval-decided', approvalId, taskId: entry.taskId, allowed });
    return { ok: true };
  }

  function list() {
    return [...approvals.values()].map((a) => ({ approvalId: a.approvalId, taskId: a.taskId, request: a.request }));
  }

  // A stopped task leaves no approval behind: the tool runner resolves its own
  // wait on the abort signal, and this clears the waiting list.
  function cancelTask(taskId) {
    for (const [id, entry] of approvals) {
      if (entry.taskId === taskId) {
        approvals.delete(id);
        entry.resolve({ allowed: false, note: 'Stopped by the person.', stopped: true });
      }
    }
  }

  function isAcceptAll(taskId) {
    return acceptAllTasks.has(taskId);
  }

  function allowsCommands(taskId) {
    return commandTasks.has(taskId);
  }

  function forgetCommands(taskId) {
    if (commandTasks.delete(taskId)) emit({ type: 'state' });
  }

  return { askPerson, decide, list, cancelTask, isAcceptAll, allowsCommands, forgetCommands, commandTasks: () => [...commandTasks] };
}