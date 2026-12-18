// files.js — list, search and read files.
//
// listFiles, searchText and readFile each take (root, args) and return
// { ok: true, text } or { ok: false, reason }. Every path that comes in goes
// through resolveInside first, so a link or a short name cannot lead out of
// the allowed folder. Links are never followed: a walk shows them as
// "name (link, not followed)" and a search skips them, because a link that
// was not resolved could point anywhere.
//
// The walking and reading helpers live in files-walk.js.

import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInside } from './paths.js';
import { globProblem, globToRegExp } from './glob.js';
import {
  MAX_ENTRIES, MAX_MATCHES, MAX_LINE, MAX_FILE_BYTES, BINARY_CHECK_BYTES,
  SEARCH_TIME_MS,
  walkTree, renderTree, collectFiles, looksBinary, splitLines, lineSnippet,
} from './files-walk.js';

export { globToRegExp };

const win = path.win32;

const DEFAULT_DEPTH = 2;
const DEFAULT_LINE_COUNT = 400;
const MAX_CONTEXT = 10;
const MAX_CONTEXT_MATCHES = 40;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function wholeNumber(value) {
  return typeof value === 'number' && Number.isInteger(value);
}

// ---------------------------------------------------------------- arguments

// The folder a listing or a search starts from.
async function startFolder(root, args, name, resolve = resolveInside) {
  if (args === undefined || args === null) args = {};
  if (!isPlainObject(args)) return { ok: false, reason: `The ${name} arguments are not an object.` };
  const requested = args.path === undefined ? '.' : args.path;
  if (typeof requested !== 'string') return { ok: false, reason: 'The path argument must be text.' };

  const target = await resolve(root, requested);
  if (!target.ok) return target;

  let stat = null;
  try {
    stat = await fs.lstat(target.absPath);
  } catch {
    return { ok: false, reason: `The path ${target.relPath} does not exist. List the folder itself with path "." to see what is there.` };
  }
  if (!stat.isDirectory()) {
    return { ok: false, reason: `The path ${target.relPath} is a file, not a folder. List the folder that holds it, or read the file.` };
  }
  return { ok: true, absPath: target.absPath, relPath: target.relPath };
}

function folderName(absPath, relPath) {
  return relPath === '.' ? (win.basename(absPath) || absPath) : relPath;
}

// ---------------------------------------------------------------- listFiles

// deps.resolve replaces resolveInside (full access mode); deps.skip(absPath)
// leaves blocked entries out of the walk.
export async function listFiles(root, args, deps = {}) {
  const folder = await startFolder(root, args, 'listFiles', deps.resolve || resolveInside);
  if (!folder.ok) return folder;

  const depth = args && args.depth !== undefined ? args.depth : DEFAULT_DEPTH;
  if (!wholeNumber(depth) || depth < 0) {
    return { ok: false, reason: 'depth must be a whole number of levels below the folder, for example 2.' };
  }

  const state = { count: 0, truncated: false, skip: deps.skip || null, skipped: 0 };
  const nodes = await walkTree(folder.absPath, 1, depth, state);

  const lines = [`${folderName(folder.absPath, folder.relPath)}/`];
  renderTree(nodes, 1, lines);
  if (state.truncated) {
    lines.push(`… the list was cut at ${MAX_ENTRIES} entries. Ask for a smaller folder to see the rest.`);
  }
  if (state.skipped > 0) lines.push(blockedNote(state.skipped));
  return { ok: true, text: lines.join('\n') };
}

// ---------------------------------------------------------------- readFile

export async function readFile(root, args, deps = {}) {
  if (args === undefined || args === null) args = {};
  if (!isPlainObject(args)) return { ok: false, reason: 'The readFile arguments are not an object.' };

  const requested = args.path;
  if (typeof requested !== 'string' || requested.trim() === '') {
    return { ok: false, reason: 'The path argument is missing. Give the file to read, for example "src/app.js".' };
  }
  const startLine = args.start_line === undefined ? 1 : args.start_line;
  if (!wholeNumber(startLine) || startLine < 1) {
    return { ok: false, reason: 'start_line must be a whole number, counted from 1.' };
  }
  const lineCount = args.line_count === undefined ? DEFAULT_LINE_COUNT : args.line_count;
  if (!wholeNumber(lineCount) || lineCount < 1) {
    return { ok: false, reason: 'line_count must be a whole number of lines, for example 400.' };
  }

  const target = await (deps.resolve || resolveInside)(root, requested);
  if (!target.ok) return target;

  let stat = null;
  try {
    stat = await fs.lstat(target.absPath);
  } catch {
    return { ok: false, reason: `The file ${target.relPath} does not exist. List the folder to see what is there.` };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: `The path ${target.relPath} is a folder, not a file. List it to see what it holds.` };
  }

  if (await looksBinary(target.absPath)) {
    return {
      ok: false,
      reason: `The file ${target.relPath} looks like binary: it has a null byte in its first ${BINARY_CHECK_BYTES.toLocaleString('en-US')} bytes. The file tools read text only.`,
    };
  }

  let text;
  try {
    text = await fs.readFile(target.absPath, 'utf8');
  } catch (err) {
    return { ok: false, reason: `The file ${target.relPath} could not be read: ${err && err.message}.` };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const lines = splitLines(text);
  const total = lines.length;
  const rel = target.relPath;

  if (total === 0) return { ok: true, text: `${rel} (0 lines)\nThe file is empty.` };

  const first = startLine;
  const last = Math.min(total, startLine - 1 + lineCount);
  const header = first > total || (first === 1 && last === total)
    ? `${rel} (${total} lines)`
    : `${rel} (${total} lines, showing ${first} to ${last})`;

  if (first > total) {
    return {
      ok: true,
      text: `${header}\nThe file has ${total} lines, so lines ${first} to ${first + lineCount - 1} are past the end.`,
    };
  }

  const width = String(total).length;
  const out = [header];
  for (let i = first - 1; i < last; i++) {
    const line = lines[i];
    const shown = line.length > MAX_LINE
      ? `${line.slice(0, MAX_LINE)} …[cut at ${MAX_LINE.toLocaleString('en-US')} characters]`
      : line;
    out.push(`${String(i + 1).padStart(width)}  ${shown}`);
  }
  return { ok: true, text: out.join('\n') };
}

// ---------------------------------------------------------------- searchText

export async function searchText(root, args, deps = {}) {
  const now = deps.now || Date.now;
  const timeLimit = deps.timeLimitMs === undefined ? SEARCH_TIME_MS : deps.timeLimitMs;

  if (args === undefined || args === null) args = {};
  if (!isPlainObject(args)) return { ok: false, reason: 'The searchText arguments are not an object.' };

  const query = args.query;
  if (typeof query !== 'string' || query === '') {
    return { ok: false, reason: 'The query argument is missing. Give the text to look for; it is plain text, not a regular expression.' };
  }
  const ignoreCase = args.ignore_case === undefined ? false : args.ignore_case;
  if (typeof ignoreCase !== 'boolean') return { ok: false, reason: 'ignore_case must be true or false.' };

  const around = args.context === undefined ? 0 : args.context;
  if (!wholeNumber(around) || around < 0 || around > MAX_CONTEXT) {
    return { ok: false, reason: `context must be a whole number of lines from 0 to ${MAX_CONTEXT}.` };
  }
  // With lines around them, fewer matches fit in an answer.
  const maxMatches = around > 0 ? MAX_CONTEXT_MATCHES : MAX_MATCHES;

  let matcher = null;
  if (args.glob !== undefined) {
    const problem = globProblem(args.glob);
    if (problem) return { ok: false, reason: problem };
    matcher = globToRegExp(args.glob);
  }

  const requested = args.path === undefined ? '.' : args.path;
  if (typeof requested !== 'string') return { ok: false, reason: 'The path argument must be text.' };
  const target = await (deps.resolve || resolveInside)(root, requested);
  if (!target.ok) return target;

  let stat = null;
  try {
    stat = await fs.lstat(target.absPath);
  } catch {
    return { ok: false, reason: `The path ${target.relPath} does not exist. List the folder itself with path "." to see what is there.` };
  }
  const singleFile = stat.isFile();
  if (!singleFile && !stat.isDirectory()) {
    return { ok: false, reason: `The path ${target.relPath} is neither a file nor a folder.` };
  }

  const timer = { now, startedAt: now(), limit: timeLimit, timedOut: false, skip: deps.skip || null, skipped: 0 };
  const files = [];
  if (singleFile) {
    files.push({ rel: target.relPath, abs: target.absPath });
  } else {
    await collectFiles(target.absPath, target.relPath, files, timer);
  }

  const needle = ignoreCase ? query.toLowerCase() : query;
  const matches = [];
  let found = 0;
  let tooBig = 0;
  let skippedNote = null;
  let incomplete = timer.timedOut;

  for (const file of files) {
    if (matcher && !matcher.test(file.rel)) continue;
    if (now() - timer.startedAt > timeLimit) {
      incomplete = true;
      break;
    }

    let info = null;
    try {
      info = await fs.stat(file.abs);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    if (info.size > MAX_FILE_BYTES) {
      tooBig += 1;
      if (singleFile) skippedNote = `The file ${file.rel} is over 1 MB, so the search skipped it.`;
      continue;
    }
    if (await looksBinary(file.abs)) {
      if (singleFile) skippedNote = `The file ${file.rel} looks like binary, so the search skipped it.`;
      continue;
    }

    let text;
    try {
      text = await fs.readFile(file.abs, 'utf8');
    } catch {
      continue;
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    const lines = splitLines(text);
    const contextLine = (k) => matches.push(`${file.rel}-${k + 1}- ${lineSnippet(lines[k], 0, 0)}`);
    let shownTo = -1; // the last line of this file that is in the answer
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const haystack = ignoreCase ? line.toLowerCase() : line;
      const index = haystack.indexOf(needle);
      if (index !== -1) {
        found += 1;
        const from = Math.max(shownTo + 1, i - around);
        if (around > 0 && matches.length > 0 && (shownTo === -1 || from > shownTo + 1)) matches.push('--');
        for (let k = from; k < i; k++) contextLine(k);
        matches.push(`${file.rel}:${i + 1}: ${lineSnippet(line, index, needle.length)}`);
        shownTo = i;
        // The lines after it, up to the next match, which is shown as a match.
        for (let k = i + 1; k <= Math.min(lines.length - 1, i + around); k++) {
          if ((ignoreCase ? lines[k].toLowerCase() : lines[k]).includes(needle)) break;
          contextLine(k);
          shownTo = k;
        }
        if (found >= maxMatches) break;
      }
    }
    if (found >= maxMatches) break;
  }

  const where = singleFile ? target.relPath : folderName(target.absPath, target.relPath);
  const out = [];
  if (matches.length === 0) {
    if (skippedNote) {
      out.push(skippedNote);
    } else if (incomplete) {
      out.push(`The search stopped after ${timeLimit / 1000} seconds before it reached every file, and nothing matched in the files it did read. The results are incomplete.`);
    } else {
      out.push(`No lines matched "${query}" in ${where}.`);
    }
  } else {
    out.push(...matches);
    if (found >= maxMatches) {
      out.push(`… at most ${maxMatches} matches are shown. Search again with a glob or a smaller path to narrow it down.`);
    }
    if (incomplete) {
      out.push(`… the search stopped after ${timeLimit / 1000} seconds and is incomplete. Search again with a glob or a smaller path.`);
    }
  }
  if (!singleFile && tooBig > 0) out.push(`(${tooBig} ${tooBig === 1 ? 'file over 1 MB was' : 'files over 1 MB were'} not searched.)`);
  if (timer.skipped > 0) out.push(blockedNote(timer.skipped));
  return { ok: true, text: out.join('\n') };
}

function blockedNote(count) {
  return `(${count} blocked ${count === 1 ? 'entry was' : 'entries were'} left out: full access mode never reads them.)`;
}