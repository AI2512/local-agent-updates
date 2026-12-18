// changes.js — proposed changes, saving and undo.
//
// The agent never writes to a file directly. It proposes a change, the person
// sees the diff, and then it is saved or rejected. The old content is kept in
// the app's data folder (see change-store.js), so every change, or all changes
// of a task, can be undone. Old content and the change list survive a restart.
//
// A record keeps the real root, the relative path, the kind, the status, the
// line endings and the BOM of the file, and the diff.
//
// What happens on disk when a change is applied or undone lives in
// change-apply.js.

import fs from 'node:fs/promises';
import { resolveInside, isGitInternal } from './paths.js';
import { diffLines } from './diff.js';
import { createApplier } from './change-apply.js';
import {
  openStore, normalizeText, detectLineEnding, hasBom,
  decodeUtf8, countOccurrences, endingPlan,
} from './change-store.js';
import { closestPlace, occurrenceLines } from './closest.js';

const MAX_FILE_BYTES = 1024 * 1024;

export async function openChanges({ dataDir, sleep } = {}) {
  const store = await openStore(dataDir, sleep);
  const { state, saveState, readContent, writeFileAtomic, addRecord } = store;

  // One operation at a time: apply, reject, undo and accept all run one after
  // the other, so two calls at the same moment cannot both answer ok.
  let tail = Promise.resolve();
  function withLock(fn) {
    const result = tail.then(fn);
    tail = result.then(() => {}, () => {});
    return result;
  }

  function findChange(id) {
    return state.changes.find((c) => c.id === id) || null;
  }

  function view(record) {
    return {
      id: record.id,
      taskId: record.taskId,
      callId: record.callId,
      path: record.path,
      kind: record.kind,
      status: record.status,
      diff: record.diff,
      createdAt: record.createdAt,
      rejectReason: record.rejectReason,
    };
  }

  // Saving and undoing on disk (change-apply.js).
  const { applyRecord, undoRecord } = createApplier({ store, state, findChange, view });

  // ---------------------------------------------------------------- proposing

  async function prepare(root, requested) {
    if (typeof root !== 'string' || root === '') {
      return { ok: false, reason: 'A root folder is missing for the change.' };
    }
    if (typeof requested !== 'string' || requested === '') {
      return { ok: false, reason: 'The path argument is missing. Give the file, for example "src/app.js".' };
    }
    const target = await resolveInside(root, requested);
    if (!target.ok) return target;
    if (isGitInternal(target.relPath)) {
      return {
        ok: false,
        reason: `The file ${target.relPath} is inside the .git folder, which the file tools can read but not change.`,
      };
    }
    return { ok: true, target };
  }

  // The file at target as it stands: raw text, normalized text, line endings, BOM.
  async function readCurrent(target) {
    let stat = null;
    try {
      stat = await fs.lstat(target.absPath);
    } catch {
      return { ok: true, exists: false };
    }
    if (!stat.isFile()) {
      return { ok: false, reason: `The path ${target.relPath} is a folder, not a file.` };
    }
    if (stat.size > MAX_FILE_BYTES) {
      return { ok: false, reason: `The file ${target.relPath} is over 1 MB, so it cannot be edited.` };
    }
    let buf;
    try {
      buf = await fs.readFile(target.absPath);
    } catch (err) {
      return { ok: false, reason: `The file ${target.relPath} could not be read: ${err && err.message}.` };
    }
    const decoded = decodeUtf8(buf);
    if (!decoded.ok) {
      return { ok: false, reason: `The file ${target.relPath} is not valid UTF-8 text, so it cannot be edited.` };
    }
    const raw = decoded.text;
    return {
      ok: true,
      exists: true,
      raw,
      norm: normalizeText(raw),
      lineEnding: detectLineEnding(raw),
      bom: hasBom(raw),
    };
  }

  async function saveProposal(fields) {
    const record = await addRecord(fields);
    let change = view(record);
    // Accept all covers creating and editing files, never deleting them.
    if (state.acceptAll.includes(record.taskId) && record.kind !== 'delete') {
      const result = await applyRecord(record);
      change = result.ok ? view(record) : { ...change, applyReason: result.reason };
    }
    return { ok: true, change };
  }

  function checkTaskId(taskId) {
    return typeof taskId === 'string' && taskId !== ''
      ? null
      : { ok: false, reason: 'A taskId is missing for the change.' };
  }

  async function proposeEdit({ taskId, callId, root, path: relPath, oldText, newText, replaceAll = false } = {}) {
    const bad = checkTaskId(taskId);
    if (bad) return bad;
    if (typeof oldText !== 'string') return { ok: false, reason: 'old_text must be text.' };
    if (typeof newText !== 'string') return { ok: false, reason: 'new_text must be text.' };

    const prep = await prepare(root, relPath);
    if (!prep.ok) return prep;
    const { target } = prep;

    const current = await readCurrent(target);
    if (!current.ok) return current;
    if (!current.exists) {
      return { ok: false, reason: `The file ${target.relPath} does not exist. Use write_file to create it.` };
    }

    const normOld = normalizeText(oldText);
    const normNew = normalizeText(newText);
    const count = countOccurrences(current.norm, normOld);
    if (count === 0) {
      const near = closestPlace(current.norm, normOld);
      return {
        ok: false,
        reason: `old_text was not found in ${target.relPath}. ${near || 'Read the file and copy the exact lines, or use write_file to replace the whole file.'}`,
      };
    }
    if (count > 1 && replaceAll !== true) {
      const at = occurrenceLines(current.norm, normOld);
      return {
        ok: false,
        reason: `old_text was found ${count} times in ${target.relPath}, at lines ${at.join(', ')}${count > at.length ? ' and more' : ''}. Include more lines around it so it matches once, or set replace_all to true to change every one.`,
      };
    }

    const index = current.norm.indexOf(normOld);
    const full = count > 1
      ? current.norm.split(normOld).join(normNew)
      : current.norm.slice(0, index) + normNew + current.norm.slice(index + normOld.length);
    const diff = diffLines(current.norm, full);
    if (diff.hunks.length === 0) {
      return { ok: false, reason: `The file ${target.relPath} already has this content.` };
    }

    return saveProposal({
      taskId, callId, root, target, kind: 'edit',
      oldContent: current.raw, newContent: full,
      lineEnding: current.lineEnding, bom: current.bom, diff,
      ...(count > 1 ? {} : { lineEndings: endingPlan(current.raw, index, normOld.length, normNew) }),
    });
  }

  async function proposeWrite({ taskId, callId, root, path: relPath, content, append = false } = {}) {
    const bad = checkTaskId(taskId);
    if (bad) return bad;
    if (typeof content !== 'string') return { ok: false, reason: 'content must be text.' };
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      return { ok: false, reason: 'The content is over 1 MB, so the file cannot be written.' };
    }

    const prep = await prepare(root, relPath);
    if (!prep.ok) return prep;
    const { target } = prep;

    const current = await readCurrent(target);
    if (!current.ok) return current;
    const normNew = (append && current.exists ? current.norm : '') + normalizeText(content);
    if (Buffer.byteLength(normNew, 'utf8') > MAX_FILE_BYTES) return { ok: false, reason: 'The file would be over 1 MB, so it cannot be written.' };

    if (current.exists) {
      const diff = diffLines(current.norm, normNew);
      if (diff.hunks.length === 0) {
        return { ok: false, reason: `The file ${target.relPath} already has this content.` };
      }
      return saveProposal({
        taskId, callId, root, target, kind: 'edit',
        oldContent: current.raw, newContent: normNew,
        lineEnding: current.lineEnding, bom: current.bom, diff,
      });
    }

    return saveProposal({
      taskId, callId, root, target, kind: 'create',
      oldContent: '', newContent: normNew,
      lineEnding: detectLineEnding(content), bom: hasBom(content),
      diff: diffLines('', normNew),
    });
  }

  async function proposeDelete({ taskId, callId, root, path: relPath } = {}) {
    const bad = checkTaskId(taskId);
    if (bad) return bad;

    const prep = await prepare(root, relPath);
    if (!prep.ok) return prep;
    const { target } = prep;

    const current = await readCurrent(target);
    if (!current.ok) return current;
    if (!current.exists) {
      return { ok: false, reason: `The file ${target.relPath} does not exist.` };
    }

    return saveProposal({
      taskId, callId, root, target, kind: 'delete',
      oldContent: current.raw, newContent: '',
      lineEnding: current.lineEnding, bom: current.bom,
      diff: diffLines(current.norm, ''),
    });
  }

  // ---------------------------------------------------------------- applying

  async function apply(id) {
    const record = findChange(id);
    if (!record) return { ok: false, reason: `There is no change ${id}.` };
    const result = await applyRecord(record);
    return result.ok ? { ok: true, change: view(record) } : result;
  }

  // ---------------------------------------------------------------- undoing

  function undo(id) {
    const record = findChange(id);
    if (!record) return Promise.resolve({ ok: false, reason: `There is no change ${id}.` });
    // The state is judged at the moment the call is made, so an undo issued at
    // the same time as an apply cannot sneak through behind it.
    if (record.status !== 'applied') {
      return Promise.resolve({ ok: false, reason: `The change ${id} is not applied; it is ${record.status}.` });
    }
    return withLock(async () => {
      const result = await undoRecord(record);
      return result.ok ? { ok: true, change: view(record) } : result;
    });
  }

  async function undoTask(taskId, which = () => true) {
    const bad = checkTaskId(taskId);
    if (bad) return { ...bad, undone: [], failed: [] };

    const applied = state.changes
      .filter((c) => c.taskId === taskId && c.status === 'applied' && which(c))
      .sort((a, b) => b.seq - a.seq);
    const undone = [];
    const failed = [];
    for (const record of applied) {
      const result = await undoRecord(record);
      if (result.ok) undone.push(view(record));
      else failed.push({ path: record.path, reason: result.reason });
    }
    return { ok: failed.length === 0, undone, failed };
  }

  // ---------------------------------------------------------------- deciding

  async function reject(id, reason) {
    const record = findChange(id);
    if (!record) return { ok: false, reason: `There is no change ${id}.` };
    if (reason !== undefined && typeof reason !== 'string') {
      return { ok: false, reason: 'The reject reason must be text.' };
    }
    if (record.status !== 'proposed') {
      return { ok: false, reason: `The change ${id} is not proposed; it is ${record.status}.` };
    }
    record.status = 'rejected';
    record.rejectReason = reason || '';
    await saveState();
    return { ok: true, change: view(record) };
  }

  // "Accept all in this task": save this and later changes of the task without
  // asking. It covers creating and editing files, never deleting them.
  async function acceptAll(taskId) {
    const bad = checkTaskId(taskId);
    if (bad) return { ...bad, applied: [], failed: [] };

    if (!state.acceptAll.includes(taskId)) {
      state.acceptAll.push(taskId);
      await saveState();
    }
    const proposed = state.changes
      .filter((c) => c.taskId === taskId && c.status === 'proposed' && c.kind !== 'delete')
      .sort((a, b) => a.seq - b.seq);
    const applied = [];
    const failed = [];
    for (const record of proposed) {
      const result = await applyRecord(record);
      if (result.ok) applied.push(view(record));
      else failed.push({ path: record.path, reason: result.reason });
    }
    return { ok: failed.length === 0, applied, failed };
  }

  function list(taskId) {
    return state.changes
      .filter((c) => c.taskId === taskId)
      .sort((a, b) => a.seq - b.seq)
      .map(view);
  }

  function get(id) {
    const record = findChange(id);
    return record ? view(record) : null;
  }

  // Every operation that changes state runs through the lock, one after the
  // other, so two calls at the same moment cannot both answer ok.
  return {
    proposeEdit: (args) => withLock(() => proposeEdit(args)),
    proposeWrite: (args) => withLock(() => proposeWrite(args)),
    proposeDelete: (args) => withLock(() => proposeDelete(args)),
    apply: (id) => withLock(() => apply(id)),
    reject: (id, reason) => withLock(() => reject(id, reason)),
    undo, // locks itself, so an undo issued at the same time as an apply is judged at once
    undoTask: (taskId, which) => withLock(() => undoTask(taskId, which)),
    acceptAll: (taskId) => withLock(() => acceptAll(taskId)),
    list, get,
  };
}