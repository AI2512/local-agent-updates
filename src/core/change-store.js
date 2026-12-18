// change-store.js — where changes live: the text helpers and the data folder.
//
// Storage under dataDir:
//   changes.json            { seq, acceptAll: [taskId], changes: [record] }
//   content/<id>.old        the file as it was when the change was proposed
//   content/<id>.new        the file as it would be after the change
//
// New content is stored with LF line endings and no BOM; apply and undo
// convert it back with the line endings and BOM the record keeps. An edit
// whose file had mixed endings keeps a plan of every line's own ending, so
// applying it changes no line it did not have to.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;

// How long the atomic rename is tried again when the antivirus or the search
// indexer holds the file for a moment.
const WRITE_RETRY_MS = 1500;

// ---------------------------------------------------------------- text helpers

export function normalizeText(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

export function detectLineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function hasBom(text) {
  return text.charCodeAt(0) === 0xfeff;
}

export function applyEnding(text, ending) {
  return ending === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

export function decodeUtf8(buf) {
  try {
    // ignoreBOM keeps the BOM in the text, so the record can put it back.
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf) };
  } catch {
    return { ok: false };
  }
}

export function countOccurrences(haystack, needle) {
  if (needle === '') return 0;
  let count = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    count += 1;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return count;
}

// The lines of a text with the ending each one carries: "\r\n", "\n" or ""
// for a last line without an ending. Mixed endings stay mixed.
export function splitRawLines(text) {
  const lines = [];
  let i = 0;
  while (i < text.length) {
    const j = text.indexOf('\n', i);
    if (j === -1) {
      lines.push({ text: text.slice(i), eol: '' });
      break;
    }
    const crlf = j > i && text[j - 1] === '\r';
    lines.push({ text: text.slice(i, crlf ? j - 1 : j), eol: crlf ? '\r\n' : '\n' });
    i = j + 1;
  }
  return lines;
}

// Join lines with the ending of each one, the way splitRawLines split them.
export function joinRawLines(lines) {
  let out = '';
  for (const line of lines) out += line.text + line.eol;
  return out;
}

// The text with every line's own ending put back: the lines of `text` (LF)
// joined with the endings of `plan`, one per line. The ending after line i is
// plan[i]; a line beyond the plan takes the last ending of the plan, or LF
// when the plan is empty.
export function applyLineEndings(text, plan) {
  const lines = text.split('\n');
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) out += plan.length > 0 ? plan[Math.min(i - 1, plan.length - 1)] : '\n';
    out += lines[i];
  }
  return out;
}

// The ending of every line of the edited file, for a file whose lines do not
// all end the same way. The lines around the edit keep their own ending; a
// new line takes the ending of the line it replaces or follows. Returns null
// when the file has one kind of ending, so the plain lineEnding is used.
//
// The edit region is found in the raw text by walking the raw lines and their
// normalized counterparts together, so the offsets never drift.
export function endingPlan(raw, index, oldLen, newContent) {
  const hasCrlf = raw.includes('\r\n');
  const hasBareLf = raw.replace(/\r\n/g, '').includes('\n');
  if (!hasCrlf || !hasBareLf) return null;

  const rawLines = splitRawLines(raw);
  let rawOff = 0;
  let normOff = 0;
  const spans = rawLines.map((l) => {
    const span = {
      rawStart: rawOff,
      rawEnd: rawOff + l.text.length + (l.eol === '\r\n' ? 2 : l.eol === '\n' ? 1 : 0),
      normStart: normOff,
      normEnd: normOff + l.text.length + (l.eol === '' ? 0 : 1),
    };
    rawOff = span.rawEnd;
    normOff = span.normEnd;
    return span;
  });
  // The raw offset of a normalized offset, and the line it falls in.
  const mapOffset = (o) => {
    for (let k = 0; k < spans.length; k++) {
      if (o < spans[k].normEnd) return { line: k, rawOffset: spans[k].rawStart + (o - spans[k].normStart) };
    }
    return { line: rawLines.length, rawOffset: raw.length };
  };

  const a = mapOffset(index);
  const b = mapOffset(index + oldLen);
  // The region ends at a line boundary when it consumed whole lines, ending
  // and all; otherwise the rest of the last line follows the new text.
  const atBoundary = b.line >= rawLines.length || b.rawOffset === spans[b.line].rawStart;

  const regionEols = [];
  const lastRegionLine = atBoundary ? b.line - 1 : b.line;
  for (let k = a.line; k <= lastRegionLine && k < rawLines.length; k++) regionEols.push(rawLines[k].eol);
  const nextEol = b.line < rawLines.length
    ? rawLines[b.line].eol
    : (regionEols.length > 0 ? regionEols[regionEols.length - 1] : '\n');

  const newLines = newContent.split('\n');
  let region = '';
  for (let k = 0; k < newLines.length; k++) {
    region += newLines[k];
    if (k < newLines.length - 1) {
      region += k < regionEols.length ? regionEols[k] : nextEol;
    } else if (!newContent.endsWith('\n') && atBoundary && regionEols.length > 0) {
      region += regionEols[regionEols.length - 1];
    }
  }

  const finalRaw = raw.slice(0, a.rawOffset) + region + raw.slice(b.rawOffset);
  return splitRawLines(finalRaw).map((l) => l.eol);
}

// ---------------------------------------------------------------- the data folder

// The highest change number already stored in the content folder, so a new
// record never overwrites the old content of an earlier one.
async function maxSeqInContent(contentDir) {
  let names;
  try {
    names = await fs.readdir(contentDir);
  } catch {
    return 0;
  }
  let max = 0;
  for (const name of names) {
    const match = /^c(\d+)\.(old|new)$/.exec(name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}

// A damaged changes.json is kept under another name instead of being thrown
// away, so the old content files stay traceable.
async function keepCorrupt(file) {
  const backup = win.join(win.dirname(file), `changes.corrupt.${Date.now()}.${process.pid}.json`);
  try {
    await fs.rename(file, backup);
  } catch {
    // It could not be moved aside; the content scan still protects the old files.
  }
}

async function loadState(dataDir, contentDir) {
  const empty = { seq: 0, acceptAll: [], changes: [] };
  const file = win.join(dataDir, 'changes.json');
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { state: empty, recovered: 0 };
    await keepCorrupt(file);
    return { state: empty, recovered: await maxSeqInContent(contentDir) };
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !Array.isArray(data.changes)) throw new Error('bad shape');
    return {
      state: {
        seq: Number.isInteger(data.seq) && data.seq >= 0 ? data.seq : 0,
        acceptAll: Array.isArray(data.acceptAll) ? data.acceptAll.filter((x) => typeof x === 'string') : [],
        changes: data.changes.filter((c) => c && typeof c === 'object' && typeof c.id === 'string'),
      },
      recovered: 0,
    };
  } catch {
    await keepCorrupt(file);
    return { state: empty, recovered: await maxSeqInContent(contentDir) };
  }
}

export async function openStore(dataDir, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  if (typeof dataDir !== 'string' || dataDir === '') {
    throw new TypeError('openStore needs a dataDir.');
  }
  const contentDir = win.join(dataDir, 'content');
  await fs.mkdir(contentDir, { recursive: true });
  const { state, recovered } = await loadState(dataDir, contentDir);
  // After a damaged changes.json the numbering continues past the content
  // files that are still on disk, so nothing is overwritten.
  state.seq = Math.max(state.seq, recovered);

  async function saveState() {
    const file = win.join(dataDir, 'changes.json');
    const tmp = win.join(dataDir, `changes.json.${process.pid}.${Date.now()}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(state, null, 1), 'utf8');
    await fs.rename(tmp, file);
  }

  function readContent(id, which) {
    return fs.readFile(win.join(contentDir, `${id}.${which}`), 'utf8');
  }

  // Write through a temporary file in the same folder, then rename over the
  // old. The rename can fail for a moment when the antivirus or the search
  // indexer holds the file, so it is tried again for a short time; when it
  // still fails, the temporary file is removed and nothing is left behind.
  async function writeFileAtomic(absPath, text) {
    const dir = win.dirname(absPath);
    const name = win.basename(absPath);
    const tmp = win.join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(tmp, text, 'utf8');
    const deadline = Date.now() + WRITE_RETRY_MS;
    for (;;) {
      try {
        await fs.rename(tmp, absPath);
        return;
      } catch (err) {
        const retryable = err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES';
        if (!retryable || Date.now() >= deadline) {
          await fs.rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
        await sleep(WRITE_RETRY_MS / 10);
      }
    }
  }

  // A new record with its two content files, saved into the change list.
  async function addRecord(fields) {
    state.seq += 1;
    const id = `c${state.seq}`;
    const record = {
      id,
      seq: state.seq,
      taskId: fields.taskId,
      callId: fields.callId, // the tool call that made it, for going back in the chat (rewind.js)
      root: fields.root,
      path: fields.target.relPath,
      kind: fields.kind,
      status: 'proposed',
      lineEnding: fields.lineEnding,
      lineEndings: Array.isArray(fields.lineEndings) ? fields.lineEndings : undefined,
      bom: fields.bom,
      diff: fields.diff,
      createdAt: Date.now(),
      rejectReason: null,
      appliedAt: null,
    };
    await fs.writeFile(win.join(contentDir, `${id}.old`), fields.oldContent, 'utf8');
    await fs.writeFile(win.join(contentDir, `${id}.new`), fields.newContent, 'utf8');
    state.changes.push(record);
    await saveState();
    return record;
  }

  return { state, saveState, readContent, writeFileAtomic, addRecord };
}