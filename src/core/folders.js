// folders.js — the list of allowed folders and their options.
//
// Only the person can add a folder, through the Windows folder picker; there
// is no tool for this. The list is saved as JSON in the app's data folder.
// A damaged file is renamed to folders.broken.json and the list starts empty,
// so damage never results in more access.

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkNewFolder, winLower } from './paths.js';

const win = path.win32;

// Is `child` the same folder as `parent`, or below it? A plain startsWith is
// wrong: "D:\app-private" is not inside "D:\app".
function isInside(parent, child) {
  if (winLower(parent) === winLower(child)) return true;
  const prefix = parent.endsWith(win.sep) ? parent : parent + win.sep;
  return winLower(child).startsWith(winLower(prefix));
}

const LIST_FILE = 'folders.json';
const BROKEN_FILE = 'folders.broken.json';
const ACCESS = ['read', 'edit'];

function samePath(a, b) {
  return winLower(a) === winLower(b);
}

function entryProblem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object';
  if (typeof raw.id !== 'string' || raw.id.length === 0) return 'id is missing';
  if (typeof raw.path !== 'string' || raw.path.length === 0) return 'path is missing';
  if (typeof raw.name !== 'string') return 'name is missing';
  if (!ACCESS.includes(raw.access)) return 'access is missing';
  if (typeof raw.autoRun !== 'boolean') return 'autoRun is missing';
  // review may be missing in files saved before the option existed.
  if (raw.review !== undefined && typeof raw.review !== 'boolean') return 'review is missing';
  // moved may be missing in files saved before the pin existed.
  if (raw.moved !== undefined && typeof raw.moved !== 'boolean') return 'moved is missing';
  return null;
}

function asEntry(raw) {
  return {
    id: raw.id,
    path: raw.path,
    name: raw.name,
    access: raw.access,
    autoRun: raw.autoRun,
    review: raw.review === undefined ? true : raw.review,
    moved: raw.moved === true,
  };
}

function normalizeOptions(options) {
  if (options === undefined || options === null) return { access: 'read', autoRun: true, review: true };
  if (typeof options !== 'object' || Array.isArray(options)) return null;
  const access = options.access === undefined ? 'read' : options.access;
  if (!ACCESS.includes(access)) return null;
  const autoRun = options.autoRun === undefined ? true : options.autoRun;
  if (typeof autoRun !== 'boolean') return null;
  const review = options.review === undefined ? true : options.review;
  if (typeof review !== 'boolean') return null;
  return { access, autoRun, review };
}

async function breakFile(file) {
  const broken = path.win32.join(path.win32.dirname(file), BROKEN_FILE);
  try {
    await fs.rename(file, broken);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
}

async function save(file, list) {
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  await fs.rename(tmp, file);
}

async function realFolder(p) {
  try {
    return await fs.realpath(p);
  } catch {
    return null;
  }
}

// Is this entry's path the protected folder itself, inside it, or a folder
// that contains it? Such an entry is dropped when the list is loaded, so a
// folders.json changed on disk cannot grant access to a protected folder.
async function protectedHit(entryPath, protectedPath) {
  if (typeof protectedPath !== 'string' || protectedPath === '') return false;
  const realEntry = (await realFolder(entryPath)) || win.resolve(entryPath);
  const realProtected = (await realFolder(protectedPath)) || win.resolve(protectedPath);
  return isInside(realProtected, realEntry) || isInside(realEntry, realProtected);
}

async function load(file, protectedPaths, realpath) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed)) {
    await breakFile(file);
    return [];
  }

  const list = [];
  for (const raw of parsed) {
    if (entryProblem(raw)) {
      await breakFile(file);
      return [];
    }
    let hit = false;
    for (const protectedPath of protectedPaths) {
      if (await protectedHit(raw.path, protectedPath)) {
        hit = true;
        break;
      }
    }
    // A protected entry is dropped, not treated as damage: the rest of the
    // list stays. An allowed folder that cannot be found right now (moved,
    // or its drive disconnected) is kept, because the window shows a message
    // for it.
    if (hit) continue;
    // The real location was pinned when the folder was added. Check it again
    // now: a folder later replaced by a junction resolves somewhere else,
    // and every tool would follow it wherever the junction points.
    const real = await realpath(raw.path);
    list.push({ ...asEntry(raw), moved: real !== null && !samePath(real, raw.path) });
  }
  return list;
}

export async function openFolders({ dataDir, protectedPaths = [], homeDir = null, realpath = null }) {
  if (typeof dataDir !== 'string' || dataDir.length === 0) {
    throw new Error('openFolders needs a dataDir.');
  }
  const realPathOf = typeof realpath === 'function' ? realpath : (p) => realFolder(p);
  await fs.mkdir(dataDir, { recursive: true });
  const file = path.win32.join(dataDir, LIST_FILE);
  const list = await load(file, protectedPaths, realPathOf);
  const persist = () => save(file, list);

  function get(id) {
    const found = list.find((entry) => entry.id === id);
    return found ? asEntry(found) : undefined;
  }

  return {
    list() {
      return list.map(asEntry);
    },

    get,

    async add(folderPath, options) {
      const opts = normalizeOptions(options);
      if (!opts) return { ok: false, reason: 'The folder options are wrong: access must be "read" or "edit" and autoRun must be true or false.' };

      const checked = await checkNewFolder(folderPath, protectedPaths, homeDir);
      if (!checked.ok) return checked;

      const real = checked.realPath;
      // Allowed folders must not overlap: a folder added inside or around
      // another would let an edit folder change files in a read-only folder
      // inside it.
      for (const entry of list) {
        if (samePath(entry.path, real)) continue;
        if (isInside(real, entry.path)) {
          return { ok: false, reason: `The folder ${real} contains ${entry.path}, which is already allowed. Allowed folders must not be inside or around each other.` };
        }
        if (isInside(entry.path, real)) {
          return { ok: false, reason: `The folder ${real} is inside ${entry.path}, which is already allowed. Allowed folders must not be inside or around each other.` };
        }
      }
      const existing = list.find((entry) => samePath(entry.path, real));
      if (existing) {
        existing.access = opts.access;
        existing.autoRun = opts.autoRun;
        existing.review = opts.review;
        await persist();
        return { ok: true, folder: asEntry(existing) };
      }

      const entry = {
        id: randomUUID(),
        path: real,
        name: path.win32.basename(real),
        access: opts.access,
        autoRun: opts.autoRun,
        review: opts.review,
      };
      list.push(entry);
      await persist();
      return { ok: true, folder: asEntry(entry) };
    },

    async update(id, options) {
      const entry = list.find((item) => item.id === id);
      if (!entry) return { ok: false, reason: `No allowed folder with the id ${id} exists.` };
      if (options === undefined || options === null || typeof options !== 'object') {
        return { ok: false, reason: 'Nothing to update: access and autoRun are both missing.' };
      }
      if (options.access !== undefined) {
        if (!ACCESS.includes(options.access)) {
          return { ok: false, reason: 'access must be "read" or "edit".' };
        }
        entry.access = options.access;
      }
      if (options.autoRun !== undefined) {
        if (typeof options.autoRun !== 'boolean') {
          return { ok: false, reason: 'autoRun must be true or false.' };
        }
        entry.autoRun = options.autoRun;
      }
      if (options.review !== undefined) {
        if (typeof options.review !== 'boolean') {
          return { ok: false, reason: 'review must be true or false.' };
        }
        entry.review = options.review;
      }
      if (options.access === undefined && options.autoRun === undefined && options.review === undefined) {
        return { ok: false, reason: 'Nothing to update: access, autoRun and review are all missing.' };
      }
      await persist();
      return { ok: true, folder: asEntry(entry) };
    },

    async remove(id) {
      const index = list.findIndex((entry) => entry.id === id);
      if (index === -1) return { ok: false, reason: `No allowed folder with the id ${id} exists.` };
      list.splice(index, 1);
      await persist();
      return { ok: true };
    },
  };
}