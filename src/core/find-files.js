// find-files.js — finds files by name. findFiles(root, { glob, path, newest })
// answers the paths that match with their size and the time they were changed.
// A glob without a slash is matched against the file's name in any folder.

import fs from 'node:fs/promises';
import { resolveInside } from './paths.js';
import { globProblem, globToRegExp } from './glob.js';
import { collectFiles, SEARCH_TIME_MS } from './files-walk.js';

const MAX_SHOWN = 200;
const MAX_SORTED = 5000; // with more matches than this, the newest would take too long to find

export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function timeText(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export async function findFiles(root, args, deps = {}) {
  if (args.glob === undefined) return { ok: false, reason: 'The glob argument is missing. Give the name to look for, for example "*.png" or "src/**/player*.gd".' };
  const problem = globProblem(args.glob);
  if (problem) return { ok: false, reason: problem };
  if (args.newest !== undefined && typeof args.newest !== 'boolean') return { ok: false, reason: 'newest must be true or false.' };
  const requested = args.path === undefined ? '.' : args.path;
  if (typeof requested !== 'string') return { ok: false, reason: 'The path argument must be text.' };
  const target = await (deps.resolve || resolveInside)(root, requested);
  if (!target.ok) return target;
  let stat = null;
  try {
    stat = await fs.stat(target.absPath);
  } catch {
    stat = null;
  }
  if (stat === null || !stat.isDirectory()) return { ok: false, reason: `The path ${target.relPath} is not a folder. Give the folder to look in.` };

  const now = deps.now || Date.now;
  const limit = deps.timeLimitMs === undefined ? SEARCH_TIME_MS : deps.timeLimitMs;
  const timer = { now, startedAt: now(), limit, timedOut: false, skip: deps.skip || null, skipped: 0 };
  const files = [];
  await collectFiles(target.absPath, target.relPath, files, timer);
  const matcher = globToRegExp(args.glob.replace(/\\/g, '/'));
  const byName = !/[\\/]/.test(args.glob);
  const matches = files.filter((f) => matcher.test(byName ? f.rel.split(/[\\/]/).pop() : f.rel));

  const sorting = args.newest === true && matches.length <= MAX_SORTED;
  const listed = sorting ? matches : matches.slice(0, MAX_SHOWN);
  const entries = [];
  for (const file of listed) {
    try {
      const info = await fs.stat(file.abs);
      entries.push({ rel: file.rel, size: info.size, time: info.mtime });
    } catch {
      // Gone since the folder was read.
    }
  }
  if (sorting) entries.sort((a, b) => b.time - a.time);

  const out = [];
  if (matches.length === 0) out.push(`No file matches "${args.glob}" in ${target.relPath === '.' ? 'the folder' : target.relPath}.`);
  else out.push(`${matches.length} ${matches.length === 1 ? 'file matches' : 'files match'} "${args.glob}"${sorting ? ', newest first' : ''}:`);
  for (const e of entries.slice(0, MAX_SHOWN)) out.push(`${e.rel}  (${sizeText(e.size)}, ${timeText(e.time)})`);
  if (matches.length > MAX_SHOWN) out.push(`… ${matches.length - MAX_SHOWN} more are not shown. Use a narrower glob or path.`);
  if (args.newest === true && !sorting) out.push(`(Too many matches to sort by time: at most ${MAX_SORTED.toLocaleString('en-US')}. Use a narrower glob or path.)`);
  if (timer.timedOut) out.push(`… the search stopped after ${limit / 1000} seconds before it reached every folder, so files may be missing. Give a smaller path.`);
  if (timer.skipped > 0) out.push(`(${timer.skipped} blocked entries were left out: full access mode never reads them.)`);
  return { ok: true, text: out.join('\n') };
}
