// Is this path inside the allowed folder?
//
// resolveInside(root, requested) is the gate every path coming from the model or
// from a project file passes through right before it is used. It returns the real
// location, never the requested one, so links, junctions and short names such as
// GIT~1 cannot lead out of the folder.

import path from 'node:path';
import fs from 'node:fs/promises';

const win = path.win32;

const DEVICES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

// Does this path start with two slashes of either kind? A network path
// (\\server\share) or a device path (\\?\C:\...). Checked before anything is
// looked up, so a mixed form such as /\server\share is refused by its shape
// too, not by a failed lookup.
function startsWithTwoSlashes(value) {
  return value.startsWith('//') || value.startsWith('\\\\')
    || value.startsWith('/\\') || value.startsWith('\\/');
}

// True when any part of the path is ".git", ignoring case.
export function isGitInternal(relPath) {
  if (typeof relPath !== 'string' || relPath === '') return false;
  return relPath.split(/[\\/]/).some((part) => part.toLowerCase() === '.git');
}

import { winLower } from './case-fold.js';

export { winLower };

// A drive root such as "D:\".
function isDriveRoot(p) {
  return win.dirname(p) === p;
}

function samePath(a, b) {
  return winLower(a) === winLower(b);
}

// Is `child` the same folder as `parent`, or below it? A plain startsWith is wrong:
// "D:\app-private" is not inside "D:\app".
function isInside(parent, child) {
  if (samePath(parent, child)) return true;
  const prefix = parent.endsWith(win.sep) ? parent : parent + win.sep;
  return winLower(child).startsWith(winLower(prefix));
}

// Why is this path refused before it is even resolved? Null when it is a form we accept.
function formProblem(value) {
  if (typeof value !== 'string') return 'The path is not text.';
  if (value.includes('\0')) return 'The path contains a null character.';
  if (value.trim() === '') return 'The path is empty.';
  if (startsWithTwoSlashes(value)) {
    return 'The path starts with two slashes, which is a network or device path.';
  }
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== ':') continue;
    const after = value[i + 1];
    if (i === 1 && /[a-zA-Z]/.test(value[0]) && (after === '\\' || after === '/')) continue;
    return 'The path contains a colon, which only a drive letter at the start may have.';
  }
  const parts = value.split(/[\\/]/);
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') continue;
    const base = part.split('.')[0].toLowerCase();
    if (DEVICES.has(base)) return `The path uses the Windows device name "${part}".`;
    if (part.endsWith('.') || part.endsWith(' ')) {
      return `The part "${part}" of the path ends in a dot or a space.`;
    }
  }
  return null;
}

// How many links are followed before the path is given up on. A loop is
// caught by the seen set long before this; the limit is a backstop.
const MAX_LINK_STEPS = 256;

// Resolve the first link in `p`, if there is one.
// -> { kind: 'plain', path } when no link is found: the path is as real as it
//    gets, and a part that does not exist yet stays as asked.
// -> { kind: 'link', linkPath, path } when the first link is replaced by its
//    target plus the parts below the link.
// -> { kind: 'refused', reason } when a part is a link that cannot be read:
//    Windows still follows it, so it could lead anywhere.
async function resolveFirstLink(p) {
  const root = win.parse(p).root;
  const parts = restParts(p, root);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = win.join(current, parts[i]);
    let stat = null;
    let unreadable = false;
    try {
      stat = await fs.lstat(current);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        // The part does not exist, so nothing below it can be a link.
        return { kind: 'plain', path: win.join(current, ...parts.slice(i + 1)) };
      }
      // The part could not be read (a locked process cannot see folders
      // above the project). readlink below tells link from plain.
      unreadable = true;
    }
    if (!unreadable && !stat.isSymbolicLink()) {
      // A plain part that exists: take its real location, which resolves
      // short names such as GIT~1 and gives the real letter case.
      try {
        current = await fs.realpath(current);
      } catch {
        // Keep the part as it stands.
      }
      continue;
    }
    let target;
    try {
      target = await fs.readlink(current);
    } catch {
      if (stat && stat.isSymbolicLink()) {
        // A link whose target cannot be read (a deny entry, for example):
        // Windows still follows the junction, so it could lead outside the
        // folder. Refuse it instead of trusting it.
        return {
          kind: 'refused',
          reason: `The link ${current} could not be read, and a link that cannot be read might lead outside the folder.`,
        };
      }
      if (unreadable) {
        // Not a link and not readable: take the real location if we can.
        try {
          current = await fs.realpath(current);
        } catch {
          // Keep the part as it stands.
        }
      }
      continue;
    }
    target = target.replace(/^\\\\\?\\/, '');
    const targetRoot = win.parse(target).root;
    const resolved = targetRoot
      ? win.resolve(targetRoot, target)
      : win.resolve(win.dirname(current), target);
    return { kind: 'link', linkPath: current, path: win.join(resolved, ...parts.slice(i + 1)) };
  }
  return { kind: 'plain', path: current };
}

// The real location of `p`, resolved link by link.
//
// fs.realpath is not trusted on its own: when a link's target does not exist
// yet, or the links form a loop, it can return the path as it stands. So every
// part is walked with lstat and readlink, which work on a link whose target is
// missing. A link whose target passes through another link is followed through
// that link too. { ok: false, reason } when the links form a loop, there are
// more links than we are willing to follow, or a link cannot be read.
async function realLocation(p) {
  let current = p;
  const seenLinks = new Set();
  for (let step = 0; step < MAX_LINK_STEPS; step++) {
    const next = await resolveFirstLink(current);
    if (next.kind === 'plain') return { ok: true, path: next.path };
    if (next.kind === 'refused') return { ok: false, reason: next.reason };
    const key = winLower(next.linkPath);
    if (seenLinks.has(key)) {
      return { ok: false, reason: `The path ${p} goes through too many links, or the links form a loop.` };
    }
    seenLinks.add(key);
    current = next.path;
  }
  return { ok: false, reason: `The path ${p} goes through too many links, or the links form a loop.` };
}

// The parts of `p` that are below `current`.
function restParts(p, current) {
  const relative = win.relative(current, p);
  return relative === '' ? [] : relative.split(win.sep);
}

// The real location of a folder that must exist. Null when it does not.
async function realFolder(p) {
  try {
    return await fs.realpath(p);
  } catch {
    return null;
  }
}

// Resolve a path the model or a project file asked for against the root.
// -> { ok: true, absPath, relPath } with the real location, or { ok: false, reason }.
//
// The root is trusted only where it was pinned: its real location is looked up
// once, when the folder was allowed, and the root must still resolve to itself.
// A folder later replaced by a junction would otherwise move every tool with
// it, wherever the junction points.
export async function resolveInside(root, requested) {
  const problem = formProblem(requested);
  if (problem) return { ok: false, reason: problem };

  const realRoot = await realFolder(root);
  if (realRoot === null) return { ok: false, reason: `The folder ${root} does not exist.` };
  if (winLower(win.normalize(realRoot)) !== winLower(win.normalize(root))) {
    return {
      ok: false,
      reason: `The folder ${root} has moved or was replaced by a link. Remove it and add it again.`,
    };
  }

  const absPath = win.resolve(realRoot, requested);
  const real = await realLocation(absPath);
  if (!real.ok) return { ok: false, reason: real.reason };

  if (!isInside(realRoot, real.path)) {
    return { ok: false, reason: `${real.path} is not inside ${realRoot}.` };
  }

  const relPath = samePath(realRoot, real.path) ? '.' : win.relative(realRoot, real.path).split(win.sep).join('/');
  return { ok: true, absPath: real.path, relPath };
}

// Full access mode: resolve a path for reading. Relative paths resolve against
// the root as in resolveInside; absolute paths may point anywhere on the PC.
// The real location (links, junctions and short names followed) must not be
// on the guard's blocked list.
// -> { ok: true, absPath, relPath, outside } or { ok: false, reason, blocked? }.
// relPath is relative to the root with forward slashes when the path is inside
// it, and the absolute real location when it is outside.
export async function resolveReadable(root, requested, guard) {
  const problem = formProblem(requested);
  if (problem) return { ok: false, reason: problem };

  const realRoot = await realFolder(root);
  if (realRoot === null) return { ok: false, reason: `The folder ${root} does not exist.` };
  if (winLower(win.normalize(realRoot)) !== winLower(win.normalize(root))) {
    return {
      ok: false,
      reason: `The folder ${root} has moved or was replaced by a link. Remove it and add it again.`,
    };
  }

  const absPath = win.resolve(realRoot, requested);
  const real = await realLocation(absPath);
  if (!real.ok) return { ok: false, reason: real.reason };

  const label = guard && typeof guard.check === 'function' ? guard.check(real.path) : null;
  if (label) {
    return {
      ok: false,
      blocked: true,
      reason: `${real.path} is on the blocked list (${label}). Full access mode never reads it.`,
    };
  }

  const inside = isInside(realRoot, real.path);
  let relPath;
  if (!inside) relPath = real.path;
  else if (samePath(realRoot, real.path)) relPath = '.';
  else relPath = win.relative(realRoot, real.path).split(win.sep).join('/');
  return { ok: true, absPath: real.path, relPath, outside: !inside };
}

// May this folder be allowed? protectedPaths are the folders the app itself needs
// (Windows, Program Files, the app's own folder and so on); homeDir is the user's home.
// -> { ok: true, realPath } or { ok: false, reason }.
export async function checkNewFolder(folder, protectedPaths, homeDir) {
  const problem = formProblem(folder);
  if (problem) return { ok: false, reason: problem };
  if (!win.isAbsolute(folder)) return { ok: false, reason: `The folder ${folder} is not an absolute path.` };
  if (isDriveRoot(folder)) return { ok: false, reason: driveRootReason(folder) };

  const real = await realFolder(folder);
  if (real === null) return { ok: false, reason: `The folder ${folder} does not exist.` };
  if (isDriveRoot(real)) return { ok: false, reason: driveRootReason(real) };

  const stat = await fs.stat(real);
  if (!stat.isDirectory()) {
    return { ok: false, reason: `The folder ${folder} is a file, not a folder.` };
  }

  for (const protectedPath of protectedPaths || []) {
    if (typeof protectedPath !== 'string' || protectedPath === '') continue;
    const protectedReal = (await realFolder(protectedPath)) || win.resolve(protectedPath);
    if (isInside(protectedReal, real)) {
      return { ok: false, reason: `The folder ${real} is inside ${protectedReal}, which the app needs for itself.` };
    }
    if (isInside(real, protectedReal)) {
      return { ok: false, reason: `The folder ${real} contains ${protectedReal}, which the app needs for itself.` };
    }
  }

  if (homeDir) {
    const home = await realFolder(homeDir) || win.resolve(homeDir);
    if (samePath(home, real)) {
      return { ok: false, reason: `The folder ${real} is the home folder itself. Pick a folder inside it.` };
    }
  }

  return { ok: true, realPath: real };
}

function driveRootReason(p) {
  return `The folder ${p} is a drive root. Pick a folder inside the drive.`;
}