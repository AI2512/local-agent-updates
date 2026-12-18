// folder.js — the model folder of "Set up Qwen": which folders are fine, what is
// already in them, and the notes the setup keeps there.
//
// Nekuro's own file in the folder (NOTE_NAME) lists every file that passed
// its SHA-256 check with its size and time, so a 23 GB file is not read again at
// every look. It also marks the folder as ours: the uninstaller deletes a model
// only from a folder that has it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { hashFile } from './download.js';

const win = path.win32;
export const NOTE_NAME = 'local-agent-model.json';
// cmd.exe gives these a meaning even inside quotes, and the starter is a .bat file.
const BAD_CHARS = /[%!^"]/;

const statOf = (file) => fs.stat(file).catch(() => null);

export async function readNote(folder) {
  try {
    const data = JSON.parse(await fs.readFile(win.join(folder, NOTE_NAME), 'utf8'));
    return { runtime: typeof data.runtime === 'string' ? data.runtime : null, files: data.files && typeof data.files === 'object' ? data.files : {} };
  } catch {
    return { runtime: null, files: {} };
  }
}

export async function changeNote(folder, change) {
  const note = await readNote(folder);
  change(note);
  const file = win.join(folder, NOTE_NAME);
  await fs.writeFile(`${file}.new`, `${JSON.stringify(note, null, 2)}\n`);
  await fs.rename(`${file}.new`, file);
}

// The folder the person picked, or a Qwen4 folder inside it when it already
// holds other things: the model's files never mix with the person's.
export async function settleFolder(picked) {
  const names = await fs.readdir(picked).catch(() => []);
  const ours = names.includes(NOTE_NAME);
  return names.length === 0 || ours || /^qwen4$/i.test(win.basename(picked)) ? picked : win.join(picked, 'Qwen4');
}

// Why this folder cannot be used, or null. It is created when it is missing.
export async function folderProblem(folder) {
  if (typeof folder !== 'string' || !win.isAbsolute(folder)) return 'Choose a folder for the model.';
  if (BAD_CHARS.test(folder)) return 'The folder has one of the characters % ! ^ in its name, and Windows cannot start the model from there. Choose another one.';
  if (folder.startsWith('\\\\')) return 'The model must be on a disk of this PC, not on a network folder.';
  try {
    await fs.mkdir(folder, { recursive: true });
    const probe = win.join(folder, '.local-agent-probe');
    await fs.writeFile(probe, '');
    await fs.rm(probe, { force: true });
    return null;
  } catch (err) {
    return `Windows does not allow writing to this folder (${err.code || 'error'}). Choose another one.`;
  }
}

// Is this file there and known to be right? A file with the right size and no
// note is read once and noted.
export async function hasFile(folder, sub, file, { signal, onCheck } = {}) {
  const full = win.join(folder, sub, file.name);
  const stat = await statOf(full);
  if (!stat || !stat.isFile() || stat.size !== file.size) return false;
  const known = (await readNote(folder)).files[file.name];
  if (known && known.sha256 === file.sha256 && known.size === stat.size && known.mtime === Math.round(stat.mtimeMs)) return true;
  if (!onCheck) return false; // only a look, without reading the file
  const hash = await hashFile(full, { signal, onBytes: onCheck });
  if (hash !== file.sha256) return false;
  await noteFile(folder, sub, file);
  return true;
}

export async function noteFile(folder, sub, file) {
  const stat = await fs.stat(win.join(folder, sub, file.name));
  await changeNote(folder, (note) => {
    note.files[file.name] = { size: stat.size, mtime: Math.round(stat.mtimeMs), sha256: file.sha256 };
  });
}

// The same content under another name (the second file of both models): a second
// name for it on the same disk costs no space. True when that worked.
export async function reuseFile(folder, sub, file) {
  const { files } = await readNote(folder);
  for (const [name, known] of Object.entries(files)) {
    if (name === file.name || known.sha256 !== file.sha256) continue;
    if (!(await hasFile(folder, sub, { ...file, name }))) continue;
    const to = win.join(folder, sub, file.name);
    try {
      await fs.rm(to, { force: true });
      await fs.link(win.join(folder, sub, name), to);
      await noteFile(folder, sub, file);
      return true;
    } catch {
      return false; // a disk without links (exFAT): it is downloaded instead
    }
  }
  return false;
}

// How many bytes of these files are still missing; parts count.
export async function missingBytes(folder, sub, files) {
  const { files: known } = await readNote(folder);
  let missing = 0;
  for (const file of files) {
    if (await hasFile(folder, sub, file)) continue;
    const twin = Object.entries(known).find(([, k]) => k.sha256 === file.sha256);
    if (twin && await hasFile(folder, sub, { ...file, name: twin[0] })) continue;
    const full = await statOf(win.join(folder, sub, file.name));
    const part = await statOf(win.join(folder, sub, `${file.name}.part`));
    missing += full && full.size === file.size ? 0 : file.size - Math.min(file.size, part ? part.size : 0);
  }
  return missing;
}
