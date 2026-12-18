// setup-download.test.js — the downloader of "Set up Qwen" against a small real
// web server: resume, lost connections, wrong files, stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { downloadFile } from '../src/main/setup/download.js';
import { MODELS, RUNTIMES, VISION, totalSize } from '../src/main/setup/catalog.js';

const bytes = Buffer.alloc(300000, 0).map((_, i) => (i * 31 + (i >> 8)) & 255);
const sha256 = createHash('sha256').update(bytes).digest('hex');

// answer(req, res, n) handles request number n.
async function serve(t, answer) {
  const ranges = [];
  const server = http.createServer((req, res) => {
    ranges.push(req.headers.range || null);
    answer(req, res, ranges.length);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'la-dl-'));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { url: `http://127.0.0.1:${server.address().port}/f`, dest: path.join(dir, 'f.gguf'), ranges };
}

// Answers like Hugging Face: the whole file, or the rest of it for a range.
function send(req, res, { body = bytes, cutAfter = null } = {}) {
  const from = /bytes=(\d+)-/.exec(req.headers.range || '');
  const start = from ? Number(from[1]) : 0;
  const rest = body.subarray(start);
  res.writeHead(from ? 206 : 200, { 'content-length': rest.length, ...(from ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}) });
  if (cutAfter === null) res.end(rest);
  else res.write(rest.subarray(0, cutAfter), () => setTimeout(() => res.destroy(), 30));
}

const options = (s, more = {}) => ({ url: s.url, dest: s.dest, size: bytes.length, sha256, fetch, pauses: [5], ...more });
const exists = (f) => fs.stat(f).then(() => true, () => false);

test('a file arrives whole, checked and with its real name', async (t) => {
  const s = await serve(t, (req, res) => send(req, res));
  const phases = [];
  assert.deepEqual(await downloadFile(options(s, { onProgress: (p) => phases.push(p.phase) })), { ok: true });
  assert.ok((await fs.readFile(s.dest)).equals(bytes));
  assert.equal(await exists(`${s.dest}.part`), false);
  assert.equal(phases.at(-1), 'done');
  assert.ok(phases.includes('checking'));
});

test('a lost connection goes on where it stopped', async (t) => {
  const s = await serve(t, (req, res, n) => send(req, res, { cutAfter: n <= 2 ? 100000 : null }));
  const phases = [];
  assert.deepEqual(await downloadFile(options(s, { onProgress: (p) => phases.push(p.phase) })), { ok: true });
  assert.ok((await fs.readFile(s.dest)).equals(bytes));
  assert.equal(s.ranges[0], null);
  assert.equal(s.ranges.length, 3);
  assert.match(s.ranges[1], /^bytes=[1-9]\d*-$/);
  assert.ok(phases.includes('waiting'));
});

test('a part from before a restart is used', async (t) => {
  const s = await serve(t, (req, res) => send(req, res));
  await fs.writeFile(`${s.dest}.part`, bytes.subarray(0, 250000));
  assert.deepEqual(await downloadFile(options(s)), { ok: true });
  assert.deepEqual(s.ranges, ['bytes=250000-']);
  assert.ok((await fs.readFile(s.dest)).equals(bytes));
});

test('a server without ranges starts over, and the file is still right', async (t) => {
  const s = await serve(t, (req, res) => { res.writeHead(200); res.end(bytes); });
  await fs.writeFile(`${s.dest}.part`, Buffer.alloc(1000, 7));
  assert.deepEqual(await downloadFile(options(s)), { ok: true });
  assert.ok((await fs.readFile(s.dest)).equals(bytes));
});

test('a damaged part is thrown away and downloaded again', async (t) => {
  const s = await serve(t, (req, res) => send(req, res));
  await fs.writeFile(`${s.dest}.part`, Buffer.alloc(250000, 7));
  assert.deepEqual(await downloadFile(options(s)), { ok: true });
  assert.deepEqual(s.ranges, ['bytes=250000-', null]);
});

test('a file that is wrong twice is refused and not left behind', async (t) => {
  const s = await serve(t, (req, res) => send(req, res, { body: Buffer.alloc(bytes.length, 1) }));
  const result = await downloadFile(options(s));
  assert.equal(result.ok, false);
  assert.match(result.reason, /damaged/);
  assert.equal(await exists(s.dest), false);
  assert.equal(await exists(`${s.dest}.part`), false);
});

test('a file that is gone is a failure, a busy server is not', async (t) => {
  const gone = await serve(t, (req, res) => { res.writeHead(404); res.end(); });
  const result = await downloadFile(options(gone));
  assert.equal(result.ok, false);
  assert.match(result.reason, /HTTP 404/);
  const busy = await serve(t, (req, res, n) => { if (n < 3) { res.writeHead(503); res.end(); } else send(req, res); });
  assert.deepEqual(await downloadFile(options(busy)), { ok: true });
  assert.equal(busy.ranges.length, 3);
});

test('Pause keeps the part; a silent connection is given up and tried again', async (t) => {
  const s = await serve(t, (req, res) => { res.writeHead(200); res.write(bytes.subarray(0, 100000)); });
  const stop = new AbortController();
  const running = downloadFile(options(s, { signal: stop.signal, onProgress: () => setTimeout(() => stop.abort(), 60) }));
  const started = Date.now();
  const result = await running;
  assert.ok(Date.now() - started < 2000, 'Pause answers at once');
  assert.equal(result.stopped, true);
  assert.equal((await fs.stat(`${s.dest}.part`)).size, 100000);

  const silent = await serve(t, (req, res, n) => { if (n === 1) { res.writeHead(200); res.write(bytes.subarray(0, 5000)); } else send(req, res); });
  assert.deepEqual(await downloadFile(options(silent, { stallMs: 150 })), { ok: true });
  assert.deepEqual(silent.ranges, [null, 'bytes=5000-']);
});

test('every file of the catalog has an https address, a size and a SHA-256', () => {
  const files = [...MODELS.flatMap((m) => m.files), VISION, ...Object.values(RUNTIMES).flatMap((r) => r.files)];
  for (const f of files) {
    assert.match(f.url, /^https:\/\/(huggingface\.co|github\.com)\//);
    assert.ok(f.url.endsWith(f.name));
    assert.doesNotMatch(f.url, /resolve\/(main|v1\.8)\//, 'a moving version');
    assert.ok(Number.isSafeInteger(f.size) && f.size > 1e6, f.name);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
  }
  // The two models share their second file, so switching downloads only the first.
  assert.equal(MODELS[0].files[1].sha256, MODELS[1].files[1].sha256);
  assert.ok(totalSize(MODELS[0].files) > 35e9);
});
