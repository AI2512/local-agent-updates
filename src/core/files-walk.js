// files-walk.js — the walking and reading helpers files.js shares.
//
// The tree walk, the file collection for a search, the binary check, the line
// splitting and the match snippet all live here, so files.js stays about the
// three tools and their arguments.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;

export const SKIP_FOLDERS = new Set(['node_modules', '.git', 'dist', 'build', '.venv', '__pycache__']);
export const MAX_ENTRIES = 400;
export const MAX_MATCHES = 100;
export const MAX_LINE = 2000;
export const MAX_FILE_BYTES = 1024 * 1024;
export const BINARY_CHECK_BYTES = 8000;
export const SEARCH_TIME_MS = 5000;
export const MAX_MATCH_CHARS = 300;

// Folders a walk skips altogether, unless one of them is the path asked for.
export function isSkipped(name) {
  return SKIP_FOLDERS.has(String(name).toLowerCase());
}

// Folders first, then links, then files; each group in name order.
export function compareEntries(a, b) {
  const rank = (entry) => (entry.isSymbolicLink() ? 1 : entry.isDirectory() ? 0 : 2);
  const byKind = rank(a) - rank(b);
  if (byKind !== 0) return byKind;
  return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0;
}

export async function readDir(absDir) {
  try {
    const entries = await fs.readdir(absDir, { withFileTypes: true });
    return entries.sort(compareEntries);
  } catch {
    return [];
  }
}

// The tree below absDir, at most MAX_ENTRIES entries in total, breadth-first:
// every level near the top is listed before the levels below it, so one folder
// with many files cannot hide the rest of the project. The levels are cut at
// the entry limit, and state says when that happened.
export async function walkTree(absDir, level, depth, state) {
  const roots = [];
  let frontier = [];

  // The entries of one folder, in order; directory nodes join `collect` so
  // the next level can expand them.
  const addEntries = async (dir, out, collect) => {
    for (const entry of await readDir(dir)) {
      if (state.count >= MAX_ENTRIES) {
        state.truncated = true;
        return;
      }
      if (isSkipped(entry.name)) continue;
      if (state.skip && state.skip(win.join(dir, entry.name))) {
        state.skipped = (state.skipped || 0) + 1;
        continue;
      }
      if (entry.isSymbolicLink()) {
        const node = { name: entry.name, kind: 'link' };
        out.push(node);
        state.count += 1;
        continue;
      }
      if (!entry.isDirectory()) {
        const node = { name: entry.name, kind: 'file' };
        out.push(node);
        state.count += 1;
        continue;
      }
      const node = { name: entry.name, kind: 'dir', children: [], dir: win.join(dir, entry.name) };
      out.push(node);
      collect.push(node);
      state.count += 1;
    }
  };

  // Depth 0 asks for the folder itself and lists nothing below it.
  if (level <= depth) {
    await addEntries(absDir, roots, frontier);
    for (let l = level; l < depth && !state.truncated; l++) {
      const toExpand = frontier;
      frontier = [];
      for (const node of toExpand) {
        if (state.count >= MAX_ENTRIES) {
          state.truncated = true;
          break;
        }
        await addEntries(node.dir, node.children, frontier);
      }
    }
  }
  return roots;
}

export function renderTree(nodes, level, lines) {
  const pad = '  '.repeat(level);
  for (const node of nodes) {
    if (node.kind === 'file') lines.push(`${pad}${node.name}`);
    else if (node.kind === 'link') lines.push(`${pad}${node.name} (link, not followed)`);
    else {
      lines.push(`${pad}${node.name}/`);
      renderTree(node.children, level + 1, lines);
    }
  }
}

// Every file below absDir, links and skipped folders left out. The timer is
// checked after every folder is read, so a huge tree cannot outrun the limit
// while the files are still being collected.
export async function collectFiles(absDir, relDir, out, timer) {
  const entries = await readDir(absDir);
  if (timer.now() - timer.startedAt > timer.limit) {
    timer.timedOut = true;
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relDir === '.' ? entry.name : `${relDir}/${entry.name}`;
    const abs = win.join(absDir, entry.name);
    if (timer.skip && timer.skip(abs)) {
      timer.skipped = (timer.skipped || 0) + 1;
      continue;
    }
    if (entry.isDirectory()) {
      if (isSkipped(entry.name)) continue;
      await collectFiles(abs, rel, out, timer);
      if (timer.timedOut) return;
    } else if (entry.isFile()) {
      out.push({ rel, abs });
    }
  }
}

export async function looksBinary(absPath) {
  let handle;
  try {
    handle = await fs.open(absPath, 'r');
  } catch {
    return false;
  }
  try {
    const buf = Buffer.alloc(BINARY_CHECK_BYTES);
    const { bytesRead } = await handle.read(buf, 0, BINARY_CHECK_BYTES, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

export function splitLines(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// At most MAX_MATCH_CHARS of a line, centred on the match, with "…" where it
// was cut. A minified file with one huge line must not flood the result.
export function lineSnippet(line, index, needleLength) {
  if (line.length <= MAX_MATCH_CHARS) return line;
  const inner = MAX_MATCH_CHARS - 2;
  let start = Math.max(0, index - Math.floor(inner / 2));
  let end = start + inner;
  if (end > line.length) {
    end = line.length;
    start = Math.max(0, end - inner);
  }
  if (index + needleLength > end) {
    end = Math.min(line.length, index + needleLength);
    start = Math.max(0, end - inner);
  }
  const pre = start > 0 ? '…' : '';
  const suf = end < line.length ? '…' : '';
  return pre + line.slice(start, end) + suf;
}