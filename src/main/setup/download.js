// download.js — downloads one big file so that nothing is lost on the way.
//
// downloadFile({ url, dest, size, sha256, fetch, signal, onProgress }) writes to
// dest + ".part" and gives it its real name only when the size and the SHA-256
// are right. A part that is already there goes on where it stopped: after a lost
// connection by itself, after Pause or a restart when it is called again.
//
// It answers { ok: true } or { ok: false, reason, stopped }. A lost connection is
// not a failure: it waits and tries again until signal stops it, and onProgress
// says so ({ phase: 'waiting' }). What no waiting can fix is a failure: a full
// disk, a file the server does not have, a file that is wrong twice.

import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';

const STALL_MS = 30000; // no byte for this long: the connection is dead
const PAUSES = [2000, 5000, 15000, 30000];
const PROGRESS_MS = 250;
const HASH_CHUNK = 4 * 1024 * 1024;

async function sizeOf(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    }
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

// The SHA-256 of a file, or null when it was stopped.
export async function hashFile(file, { signal, onBytes } = {}) {
  const hash = createHash('sha256');
  let done = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: HASH_CHUNK })) {
    if (signal && signal.aborted) return null;
    hash.update(chunk);
    done += chunk.length;
    if (onBytes) onBytes(done);
  }
  return hash.digest('hex');
}

// What went wrong on this PC, in words, or null for a connection problem.
function diskReason(err) {
  if (!err) return null;
  if (err.code === 'ENOSPC') return 'The disk is full. Free some space, then continue: what is downloaded stays.';
  if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') return `Windows does not allow writing there (${err.code}). Choose another folder.`;
  if (err.code === 'ENOENT' && err.syscall === 'open') return 'The folder is gone. Choose it again.';
  return null;
}

function createThrottle(onProgress) {
  let lastAt = 0;
  return (info, always = false) => {
    const at = Date.now();
    if (typeof onProgress !== 'function' || (!always && at - lastAt < PROGRESS_MS)) return;
    lastAt = at;
    onProgress(info);
  };
}

// One connection: reads until the end, a stall, an error or the stop. Returns
// { done }, { fatal: reason } or {} when it should be tried again.
async function oneConnection({ url, part, size, fetch, signal, report, stallMs }) {
  let have = await sizeOf(part);
  if (have !== null && have > size) {
    await fs.rm(part, { force: true });
    have = null;
  }
  have = have || 0;
  if (have === size) return { done: true };

  const connection = new AbortController();
  const stop = () => connection.abort();
  signal.addEventListener('abort', stop, { once: true });
  let stall = setTimeout(stop, stallMs);
  let handle = null;
  try {
    const res = await fetch(url, { signal: connection.signal, redirect: 'follow', headers: have > 0 ? { Range: `bytes=${have}-` } : {} });
    if (res.status === 416) {
      // The server has fewer bytes than the part: the part is not ours.
      await fs.rm(part, { force: true });
      return {};
    }
    if (res.status === 404 || res.status === 401 || res.status === 403 || res.status === 410) {
      return { fatal: `The download page does not give out this file any more (HTTP ${res.status}).` };
    }
    if (res.status !== 200 && res.status !== 206) return {};
    // A server that ignores the range starts from the first byte again.
    if (res.status === 200) have = 0;
    else {
      const from = /^bytes (\d+)-/.exec(res.headers.get('content-range') || '');
      if (!from || Number(from[1]) !== have) return {};
    }
    handle = await fs.open(part, have > 0 ? 'a' : 'w');
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(stall);
      stall = setTimeout(stop, stallMs);
      await handle.write(value);
      have += value.length;
      if (have > size) return { fatal: 'The file is bigger than it should be, so it was not used.' };
      report({ phase: 'downloading', done: have, total: size });
      if (signal.aborted) return {};
    }
    return { done: have === size };
  } catch (err) {
    const reason = diskReason(err);
    return reason ? { fatal: reason } : {};
  } finally {
    clearTimeout(stall);
    signal.removeEventListener('abort', stop);
    connection.abort();
    if (handle) await handle.close().catch(() => {});
  }
}

export async function downloadFile({ url, dest, size, sha256, fetch, signal = new AbortController().signal, onProgress, stallMs = STALL_MS, pauses = PAUSES }) {
  const part = `${dest}.part`;
  const report = createThrottle(onProgress);
  const stopped = { ok: false, stopped: true, reason: 'The download is paused.' };

  let wrong = 0;
  let failures = 0;
  for (;;) {
    if (signal.aborted) return stopped;
    const before = (await sizeOf(part)) || 0;
    const result = await oneConnection({ url, part, size, fetch, signal, report, stallMs });
    if (signal.aborted) return stopped;
    if (result.fatal) return { ok: false, stopped: false, reason: result.fatal };
    if (!result.done) {
      // Progress since the last try means the internet works: the waits start small again.
      failures = ((await sizeOf(part)) || 0) > before ? 1 : failures + 1;
      report({ phase: 'waiting', done: (await sizeOf(part)) || 0, total: size }, true);
      await sleep(pauses[Math.min(failures - 1, pauses.length - 1)], signal);
      continue;
    }

    report({ phase: 'checking', done: 0, total: size }, true);
    const hash = await hashFile(part, { signal, onBytes: (done) => report({ phase: 'checking', done, total: size }) });
    if (hash === null) return stopped;
    if (hash === sha256) {
      await fs.rename(part, dest);
      report({ phase: 'done', done: size, total: size }, true);
      return { ok: true };
    }
    await fs.rm(part, { force: true });
    wrong += 1;
    if (wrong >= 2) return { ok: false, stopped: false, reason: 'The file arrived damaged twice. Try again later or on another network.' };
  }
}
