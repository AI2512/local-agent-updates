// change-apply.js — saving a proposed change and undoing an applied one.
//
// changes.js owns the proposals, the decisions and the list; this file owns
// what happens on disk when a change is applied or undone: the stale check
// against the old content, the atomic write, the line endings and BOM put
// back, and the rules that stop an undo from throwing away later work.

import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInside, isGitInternal, winLower } from './paths.js';
import { applyEnding, applyLineEndings, decodeUtf8, normalizeText } from './change-store.js';

const win = path.win32;

// Two roots are the same folder when their normalized, Windows-folded paths
// match.
function sameRoot(a, b) {
  return winLower(win.normalize(String(a))) === winLower(win.normalize(String(b)));
}

// Why a save did not reach the disk. The antivirus or the search indexer can
// hold a file for a moment; after the retries it is read-only or in use.
function saveFailureReason(relPath, err) {
  const code = err && err.code ? err.code : '';
  if (code === 'EPERM' || code === 'EACCES') {
    return `The file ${relPath} is read-only or held by another program, so the change could not be saved. Make it writable and accept the change again.`;
  }
  return `The file ${relPath} could not be saved: ${err && err.message ? err.message : String(err)}.`;
}

// The text a saved change leaves on disk: every line keeps the ending it
// carries in the record's plan, so a file with mixed endings stays mixed.
// The content may be the stored new text (LF, no BOM) or the raw old content
// (BOM and CRLF as they were), so it is normalized first.
function finalText(record, content) {
  const body = normalizeText(content);
  const out = Array.isArray(record.lineEndings)
    ? applyLineEndings(body, record.lineEndings)
    : applyEnding(body, record.lineEnding);
  return (record.bom ? '\uFEFF' : '') + out;
}

export function createApplier({ store, state, findChange, view }) {
  const { readContent, writeFileAtomic } = store;

  async function resolveRecordPath(record) {
    const target = await resolveInside(record.root, record.path);
    if (!target.ok) return target;
    if (isGitInternal(target.relPath)) {
      return { ok: false, reason: `The file ${target.relPath} is inside the .git folder, which the file tools can read but not change.` };
    }
    return { ok: true, target };
  }

  // Changes after this one that touch the same file in the same folder.
  function laterChanges(record) {
    return state.changes
      .filter((c) => c.path === record.path && c.seq > record.seq && sameRoot(c.root, record.root))
      .sort((a, b) => a.seq - b.seq);
  }

  // What the file should hold when this change is undone: the text the newest
  // undone later change restored (it was undone last, so it holds the floor),
  // or, when no later change was undone, this change's own new text.
  async function expectedContent(record) {
    const undoneLater = laterChanges(record).filter((c) => c.status === 'undone');
    if (undoneLater.length > 0) {
      return readContent(undoneLater[0].id, 'old');
    }
    return readContent(record.id, 'new');
  }

  async function applyRecord(record) {
    if (record.status !== 'proposed') {
      return { ok: false, reason: `The change ${record.id} is not proposed; it is ${record.status}.` };
    }
    const prep = await resolveRecordPath(record);
    if (!prep.ok) return prep;
    const { target } = prep;

    const oldContent = await readContent(record.id, 'old');
    const newContent = await readContent(record.id, 'new');

    let stat = null;
    try {
      stat = await fs.lstat(target.absPath);
    } catch {
      // The file is not there; each kind below decides what that means.
    }

    if (record.kind === 'delete') {
      if (stat) {
        if (!stat.isFile()) return { ok: false, reason: `The path ${target.relPath} is no longer a file.` };
        const decoded = decodeUtf8(await fs.readFile(target.absPath));
        if (!decoded.ok || decoded.text !== oldContent) {
          return { ok: false, reason: `The file ${target.relPath} changed on disk since the change was proposed. Nothing was saved; read the file again.` };
        }
        await fs.unlink(target.absPath);
      }
    } else {
      if (record.kind === 'create' && stat) {
        return { ok: false, reason: `The file ${target.relPath} already exists, so the new file was not created.` };
      }
      if (record.kind !== 'create' && !stat) {
        return {
          ok: false,
          reason: `The file ${target.relPath} no longer exists — it was deleted after the change was proposed. Nothing was saved; read the file again.`,
        };
      }
      if (stat) {
        if (!stat.isFile()) return { ok: false, reason: `The path ${target.relPath} is no longer a file.` };
        const decoded = decodeUtf8(await fs.readFile(target.absPath));
        if (!decoded.ok || decoded.text !== oldContent) {
          return { ok: false, reason: `The file ${target.relPath} changed on disk since the change was proposed. Nothing was saved; read the file again.` };
        }
      }
      try {
        await writeFileAtomic(target.absPath, finalText(record, newContent));
      } catch (err) {
        return { ok: false, reason: saveFailureReason(target.relPath, err) };
      }
    }

    record.status = 'applied';
    record.appliedAt = Date.now();
    await store.saveState();
    return { ok: true };
  }

  async function undoRecord(record) {
    if (record.status !== 'applied') {
      return { ok: false, reason: `The change ${record.id} is not applied; it is ${record.status}.` };
    }
    const prep = await resolveRecordPath(record);
    if (!prep.ok) return prep;
    const { target } = prep;

    // A newer applied change to the same file sits on top of this one; undoing
    // this change would throw that work away.
    const blocking = laterChanges(record).filter((c) => c.status === 'applied');
    if (blocking.length > 0) {
      return {
        ok: false,
        reason: `The file ${target.relPath} has a newer change (${blocking[0].id}) that was applied after it. Undo ${blocking[0].id} first.`,
      };
    }

    const oldContent = await readContent(record.id, 'old');

    let stat = null;
    try {
      stat = await fs.lstat(target.absPath);
    } catch {
      // The file is not there; each kind below decides what that means.
    }

    if (record.kind === 'delete') {
      if (stat) {
        return { ok: false, reason: `The file ${target.relPath} exists again, so the deletion cannot be undone.` };
      }
      try {
        await writeFileAtomic(target.absPath, finalText(record, oldContent));
      } catch (err) {
        return { ok: false, reason: saveFailureReason(target.relPath, err) };
      }
    } else {
      if (!stat || !stat.isFile()) {
        return { ok: false, reason: `The file ${target.relPath} no longer exists, so it cannot be restored.` };
      }
      const expected = await expectedContent(record);
      const decoded = decodeUtf8(await fs.readFile(target.absPath));
      if (!decoded.ok || normalizeText(decoded.text) !== normalizeText(expected)) {
        return {
          ok: false,
          reason: `The file ${target.relPath} was edited after the agent saved it. Undo would overwrite that work, so it was not undone.`,
        };
      }
      if (record.kind === 'create') await fs.unlink(target.absPath);
      else {
        try {
          await writeFileAtomic(target.absPath, finalText(record, oldContent));
        } catch (err) {
          return { ok: false, reason: saveFailureReason(target.relPath, err) };
        }
      }
    }

    record.status = 'undone';
    record.appliedAt = null;
    await store.saveState();
    return { ok: true };
  }

  return { applyRecord, undoRecord, resolveRecordPath };
}