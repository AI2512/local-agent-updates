// bundle.js — an update as one file, and the signed note that describes it.
//
// The update holds the app's own code: src, extension and the phone app, packed
// together. The note (latest.json) says which version it is, what is new, and the
// size and SHA-256 of the update. It is signed with the release key, whose public
// half is in release.js, so a changed note or a changed update is refused, whoever
// controls the download page.

import { createHash, sign, verify } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { isVersion } from './store.js';

const win = path.win32;
// Never rename or add one: the apps that are out there refuse an update with anything
// else in it. LocalAgent.apk is where the phone app was up to 1.0.0; now it is in src.
export const PARTS = ['src', 'extension', 'LocalAgent.apk', 'package.json'];
const MAX_BYTES = 80 * 1024 * 1024; // unpacked; our code is under 2 MB

// A path in an update: inside the app's own parts, and nothing Windows reads otherwise.
export function safePath(name) {
  if (typeof name !== 'string' || name.length > 200 || !/^[A-Za-z0-9._ -]+(\/[A-Za-z0-9._ -]+)*$/.test(name)) return false;
  const parts = name.split('/');
  return PARTS.includes(parts[0]) && parts.every((p) => !/^\.+$|[. ]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p));
}

export async function pack(appDir) {
  const files = [];
  async function add(rel) {
    const full = win.join(appDir, ...rel.split('/'));
    const stat = await fs.stat(full).catch(() => null);
    if (stat === null) return;
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(full)).sort()) await add(`${rel}/${name}`);
      return;
    }
    if (!safePath(rel)) throw new Error(`${rel} cannot go into an update.`);
    files.push({ path: rel, data: (await fs.readFile(full)).toString('base64') });
  }
  for (const part of PARTS) await add(part);
  return promisify(gzip)(Buffer.from(JSON.stringify({ format: 1, files })), { level: 9 });
}

// Writes the update into an empty folder. Throws when anything in it is not as it should be.
export async function unpack(buffer, dir) {
  const { format, files } = JSON.parse((await promisify(gunzip)(buffer, { maxOutputLength: MAX_BYTES })).toString('utf8'));
  if (format !== 1 || !Array.isArray(files) || files.length === 0) throw new Error('The update has an unknown form.');
  for (const file of files) {
    if (!safePath(file.path) || typeof file.data !== 'string') throw new Error('The update has a file in a wrong place.');
    const to = win.join(dir, ...file.path.split('/'));
    await fs.mkdir(win.dirname(to), { recursive: true });
    await fs.writeFile(to, Buffer.from(file.data, 'base64'), { flag: 'wx' });
  }
}

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

export function signNote(note, privateKey) {
  const text = JSON.stringify(note);
  return JSON.stringify({ note: text, signature: sign(null, Buffer.from(text), privateKey).toString('base64') }, null, 2);
}

// The note inside a signed text, or null when the signature or the form is wrong.
export function readNote(text, publicKey) {
  try {
    const { note: signed, signature } = JSON.parse(text);
    if (typeof signed !== 'string' || !verify(null, Buffer.from(signed), publicKey, Buffer.from(String(signature), 'base64'))) return null;
    const note = JSON.parse(signed);
    const fine = isVersion(note.version) && /^[A-Za-z0-9._-]+$/.test(note.file) && Number.isSafeInteger(note.size) && note.size > 0 && note.size < MAX_BYTES
      && /^[0-9a-f]{64}$/.test(note.sha256) && Array.isArray(note.news) && note.news.every((n) => typeof n === 'string') && typeof note.electron === 'string';
    return fine ? note : null;
  } catch {
    return null;
  }
}
