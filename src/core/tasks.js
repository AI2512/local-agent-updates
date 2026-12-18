// tasks.js — saved tasks.
//
// Each task is one JSON file in dataDir/tasks/<id>.json holding the whole
// record: id, folderId, title, status, createdAt, updatedAt and the saved
// data (the conversation and the context). Saving writes a temporary file
// and renames it over the old one, so a crash halfway cannot damage a task.
//
// openTasks scans the folder once and keeps the valid records in memory, so
// list() is synchronous and newest first. A damaged task file is renamed to
// <id>.broken.json and skipped, so damage never breaks the list.
//
// A file another program holds open — an antivirus scan, a backup, an indexer
// — is not damaged. Reading it fails with EBUSY (or a sharing violation), and
// it is skipped without being broken, so the start goes on and the file
// survives. If a rename to .broken.json also meets a busy file, the file stays
// as it is instead of throwing.

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { searchTasks } from './task-search.js';

const win = path.win32;
const DIR = 'tasks';
const TITLE_MAX = 60;

// The codes another program holding a file open produces on Windows.
const BUSY_CODES = new Set([
  'EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EOPENSTATE', 'ESHARINGVIOLATION',
]);

function isBusy(err) {
  return Boolean(err) && BUSY_CODES.has(err.code);
}

export function titleOf(firstMessage) {
  const text = String(firstMessage).trim().replace(/\s+/g, ' ');
  return text.length <= TITLE_MAX ? text : text.slice(0, TITLE_MAX);
}

function recordProblem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object';
  if (typeof raw.id !== 'string' || raw.id.length === 0) return 'id is missing';
  if (typeof raw.folderId !== 'string' || raw.folderId.length === 0) return 'folderId is missing';
  if (typeof raw.title !== 'string') return 'title is missing';
  if (typeof raw.status !== 'string') return 'status is missing';
  if (typeof raw.updatedAt !== 'string') return 'updatedAt is missing';
  return null;
}

function asEntry(raw) {
  return {
    id: raw.id,
    folderId: raw.folderId,
    title: raw.title,
    updatedAt: raw.updatedAt,
    status: raw.status,
  };
}

// dataText: the data as JSON, when the caller has it already. A long conversation is
// over a megabyte, so it is turned into text once, not twice.
async function save(file, record, dataText = JSON.stringify(record.data ?? {})) {
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  const { data, ...head } = record;
  await fs.writeFile(tmp, `${JSON.stringify(head).slice(0, -1)},"data":${dataText}}\n`, 'utf8');
  await fs.rename(tmp, file);
}

async function breakFile(file) {
  const broken = file.replace(/\.json$/, '.broken.json');
  try {
    await fs.rename(file, broken);
  } catch (err) {
    // ENOENT: the file is already gone. A busy code: another program holds
    // the file open, so it stays as it is and the list simply skips it.
    if (err && (err.code === 'ENOENT' || isBusy(err))) return;
    throw err;
  }
}

export async function openTasks({ dataDir }) {
  if (typeof dataDir !== 'string' || dataDir.length === 0) {
    throw new Error('openTasks needs a dataDir.');
  }
  const dir = win.join(dataDir, DIR);
  await fs.mkdir(dir, { recursive: true });

  const records = new Map();
  let seq = 0;
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
    names = [];
  }
  for (const name of names) {
    // A broken file is named <id>.broken.json; it also ends with .json, so it
    // is skipped here or it would be renamed again on every start.
    if (!name.endsWith('.json') || name.endsWith('.broken.json')) continue;
    const file = win.join(dir, name);
    const id = name.slice(0, -'.json'.length);
    let parsed;
    try {
      parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (err) {
      // A file another program holds open is not damaged; it is just not
      // readable right now. It is skipped without being broken, so it
      // survives the start and the window opens.
      if (isBusy(err)) continue;
      parsed = undefined;
    }
    if (recordProblem(parsed) || parsed.id !== id) {
      await breakFile(file);
      continue;
    }
    records.set(id, parsed);
    if (typeof parsed.seq === 'number' && parsed.seq > seq) seq = parsed.seq;
  }

  // What the last save wrote. A run saves after every step and every result, and often
  // nothing is new since the save before; then the disk is left alone.
  let saved = { id: null, text: '' };

  function fileOf(id) {
    return win.join(dir, `${id}.json`);
  }

  return {
    list(folderId) {
      const out = [];
      for (const record of records.values()) {
        if (folderId === undefined || folderId === null || record.folderId === folderId) {
          out.push(record);
        }
      }
      out.sort((a, b) =>
        a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : b.seq - a.seq
      );
      return out.map(asEntry);
    },

    // The tasks with these words in them, newest first.
    search: (words) => searchTasks([...records.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)), words),

    async create(folderId, firstMessage) {
      if (typeof folderId !== 'string' || folderId === '') {
        return { ok: false, reason: 'A task needs a folder id.' };
      }
      if (typeof firstMessage !== 'string' || firstMessage.trim() === '') {
        return { ok: false, reason: 'A task needs the first message as its title.' };
      }
      const now = new Date().toISOString();
      const record = {
        id: randomUUID(),
        folderId,
        title: titleOf(firstMessage),
        status: 'active',
        createdAt: now,
        updatedAt: now,
        seq: ++seq,
        data: {},
      };
      records.set(record.id, record);
      await save(fileOf(record.id), record);
      return { ok: true, task: { ...record } };
    },

    // Every record as it is, for reading only (usage.js).
    all: () => [...records.values()],

    // A task without its conversation, which can be very long.
    async info(id) {
      const record = records.get(id);
      if (!record) return { ok: false, reason: `No task with the id ${id} exists.` };
      return { ok: true, task: { ...asEntry(record), data: { effort: record.data ? record.data.effort : undefined } } };
    },

    async load(id) {
      const record = records.get(id);
      if (!record) return { ok: false, reason: `No task with the id ${id} exists.` };
      return { ok: true, task: JSON.parse(JSON.stringify(record)) };
    },

    async save(id, data) {
      const record = records.get(id);
      if (!record) return { ok: false, reason: `No task with the id ${id} exists.` };
      if (data === undefined || data === null || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, reason: 'The task data must be an object.' };
      }
      const text = JSON.stringify(data);
      record.data = data;
      if (saved.id === id && saved.text === text) return { ok: true };
      if (typeof data.status === 'string' && data.status !== '') record.status = data.status;
      record.updatedAt = new Date().toISOString();
      await save(fileOf(id), record, text);
      saved = { id, text };
      return { ok: true };
    },

    // A new name. It is not work on the task, so updatedAt and the order stay.
    async rename(id, title) {
      const record = records.get(id);
      if (!record) return { ok: false, reason: `No task with the id ${id} exists.` };
      if (typeof title !== 'string' || title.trim() === '') return { ok: false, reason: 'The name is empty.' };
      record.title = titleOf(title);
      await save(fileOf(id), record);
      return { ok: true, title: record.title };
    },

    async remove(id) {
      const record = records.get(id);
      if (!record) return { ok: false, reason: `No task with the id ${id} exists.` };
      records.delete(id);
      if (saved.id === id) saved = { id: null, text: '' };
      try {
        await fs.unlink(fileOf(id));
      } catch (err) {
        if (err && err.code !== 'ENOENT') throw err;
      }
      return { ok: true };
    },
  };
}