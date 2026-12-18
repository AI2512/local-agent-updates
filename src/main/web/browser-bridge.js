// browser-bridge.js — the bridge to the "Nekuro" extension in the
// person's own browser (any browser made from Chromium), and the web backend
// that uses it. What that browser is called: browser-name.js.
//
// The extension connects to ws://127.0.0.1:18751/ext (this PC only), from a
// chrome-extension:// origin, and proves itself with the key kept in
// dataDir\extension-key.txt, which the person copies once from Settings.
//
// The person is logged in to their accounts there, so every site Qwen
// uses there is approved first, once per task: before opening an address,
// before acting on the page that is open, and before Qwen sees a page that a
// click, typing or going back led to.
//
// Downloads: the extension saves Qwen's downloads under the person's download
// folder in Qwen\, then sends { type: 'download', path, name }. The bridge
// copies the file into the task's folder (downloads.js) and tells Qwen with the
// next page result.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { acceptUpgrade } from '../ws.js';
import { askAndWait } from '../../core/ask.js';
import { siteOf } from '../../core/sites.js';
import { deliverDownload } from './downloads.js';

const win = path.win32;
export const EXT_PORT = 18751;
const CALL_MS = 60000;
export const NOT_CONNECTED = 'The extension in the person\'s browser is not connected. Ask the person to open that browser and check the "Nekuro" extension, or to choose "His own" browser in Settings.';

function readKey(file) {
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(text)) return text;
  } catch {
    // A new key below.
  }
  const key = randomBytes(32).toString('hex');
  fs.mkdirSync(win.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${key}\n`, 'utf8');
  return key;
}

function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function createBrowserBridge({ dataDir, port = EXT_PORT, onStatus = () => {}, browser = { get: () => null, connected: async () => null } }) {
  const nameOf = () => (browser.get() || { name: null }).name;
  const keyFile = win.join(dataDir, 'extension-key.txt');
  let key = readKey(keyFile);
  let conn = null;
  let server = null;
  let pinger = null;
  const pending = new Map();
  const approved = new Map(); // taskId -> Set of sites
  let lastCtx = null;
  let notes = [];

  // Only a file in a folder named Qwen (the extension's download folder) that
  // is less than an hour old is taken, so the message cannot move other files.
  function takeDownload(msg) {
    const file = String(msg.path || '');
    const name = String(msg.name || win.basename(file));
    let stat = null;
    try {
      stat = fs.statSync(file);
    } catch {
      stat = null;
    }
    if (!win.isAbsolute(file) || win.basename(win.dirname(file)).toLowerCase() !== 'qwen' || !stat || !stat.isFile() || Date.now() - stat.mtimeMs > 3600000) return;
    const folder = lastCtx && lastCtx.folder;
    if (!folder || folder.access !== 'edit') {
      notes.push(`The download ${name} stayed in the browser's Downloads\\Qwen folder: downloads are saved only into a folder with edit access.`);
      return;
    }
    const saved = deliverDownload(file, folder.path, name);
    notes.push(saved.ok ? `Downloaded ${name} into the folder as ${saved.relPath}.` : `The download of ${name} could not be saved into the folder: ${saved.reason}`);
  }

  function dropPending(reason) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }

  function onUpgrade(req, socket) {
    const url = String(req.url || '');
    const origin = String(req.headers.origin || '');
    if (!url.startsWith('/ext') || !origin.startsWith('chrome-extension://')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const c = acceptUpgrade(req, socket);
    if (!c) return;
    let authed = false;
    const fromPort = socket.remotePort;
    const timer = setTimeout(() => {
      if (!authed) c.close(1008);
    }, 5000);
    c.on('message', (text) => {
      let msg = null;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (!authed) {
        if (msg && msg.type === 'hello' && sameKey(String(msg.key || ''), key)) {
          authed = true;
          clearTimeout(timer);
          if (conn && conn !== c) conn.close(1000);
          conn = c;
          c.send(JSON.stringify({ type: 'welcome' }));
          onStatus(true);
          browser.connected(fromPort, port).then((found) => { if (found && conn === c) onStatus(true); }, () => {});
        } else {
          c.send(JSON.stringify({ type: 'refused', reason: 'The key does not match. Copy it again from Nekuro: Settings, What Qwen may do, Use the web.' }));
          c.close(1008);
        }
        return;
      }
      if (msg && msg.type === 'download') {
        takeDownload(msg);
        return;
      }
      if (msg && msg.type === 'download-failed') {
        notes.push(`The download of ${String(msg.name || 'a file')} did not finish (${String(msg.error || 'interrupted')}).`);
        return;
      }
      if (msg && msg.type === 'result' && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(String(msg.error || 'The extension could not do that.')));
      }
    });
    c.on('close', () => {
      clearTimeout(timer);
      if (conn === c) {
        conn = null;
        dropPending('The extension in the browser disconnected.');
        onStatus(false);
      }
    });
  }

  function start() {
    if (server) return;
    server = http.createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    server.on('upgrade', onUpgrade);
    server.on('error', () => {
      // The port is taken: the extension cannot connect, and the tools say so.
    });
    server.listen(port, '127.0.0.1');
    pinger = setInterval(() => {
      if (conn) conn.send(JSON.stringify({ type: 'ping' }));
    }, 20000);
  }

  function stop() {
    if (pinger) clearInterval(pinger);
    pinger = null;
    if (conn) conn.close(1001);
    conn = null;
    if (server) server.close();
    server = null;
  }

  function call(op, args = {}) {
    if (!conn) return Promise.reject(new Error(NOT_CONNECTED));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('The extension in the browser did not answer in time.'));
      }, CALL_MS);
      pending.set(id, { resolve, reject, timer });
      conn.send(JSON.stringify({ type: 'call', id, op, args }));
    });
  }

  // A page result carries the download notes since the last one.
  function withNotes(result) {
    if (!result || typeof result !== 'object' || notes.length === 0) return result;
    const note = [result.note, ...notes].filter(Boolean).join(' ');
    notes = [];
    return { ...result, note };
  }

  async function approve(url, ctx) {
    lastCtx = ctx;
    const site = siteOf(url);
    if (!site) throw new Error(`"${url}" is not a web address Qwen may use.`);
    let set = approved.get(ctx.taskId);
    if (!set) {
      set = new Set();
      approved.set(ctx.taskId, set);
    }
    if (set.has(site)) return;
    const decision = await askAndWait({
      askPerson: ctx.askPerson,
      emit: ctx.emit,
      callId: ctx.callId,
      name: 'browser-site',
      title: `Qwen wants to use ${site} in your ${nameOf() || 'browser'}`,
      detail: `Address: ${String(url).slice(0, 160)}. You may be logged in there, so he could act as you. Allow ${site} for this task?`,
      signal: ctx.signal,
    });
    if (!decision.allowed) {
      throw new Error(decision.stopped ? 'Stopped by the person.' : `The person did not allow ${site}. Do not use it in this task.`);
    }
    set.add(site);
  }

  async function currentUrl() {
    const now = await call('url');
    const url = now && now.url ? now.url : '';
    if (!/^https?:/i.test(url)) throw new Error('No page is open. Use browser_open or web_search first.');
    return url;
  }

  // A page a click, typing or going back led to: shown only once its site is allowed.
  async function checked(result, ctx) {
    if (result && result.url && /^https?:/i.test(result.url)) await approve(result.url, ctx);
    return result;
  }

  const backend = {
    async search(query) {
      // DuckDuckGo's plain results page; no account is involved.
      return call('search', { query });
    },
    async open(url, ctx) {
      await approve(url, ctx);
      return withNotes(await checked(await call('open', { url }), ctx));
    },
    async read(part, ctx) {
      await approve(await currentUrl(), ctx);
      return withNotes(await call('read', { part }));
    },
    async click(n, ctx) {
      await approve(await currentUrl(), ctx);
      return withNotes(await checked(await call('click', { n }), ctx));
    },
    async type(n, text, submit, ctx) {
      await approve(await currentUrl(), ctx);
      return withNotes(await checked(await call('type', { n, text, submit }), ctx));
    },
    async scroll(direction, ctx) {
      await approve(await currentUrl(), ctx);
      return withNotes(await call('scroll', { direction }));
    },
    async back(ctx) {
      await approve(await currentUrl(), ctx);
      return withNotes(await checked(await call('back'), ctx));
    },
    async screenshot(ctx) {
      await approve(await currentUrl(), ctx);
      return call('screenshot');
    },
  };

  return {
    start,
    stop,
    backend,
    info: () => ({ key, connected: Boolean(conn), port, browser: browser.get() }),
    resetKey() {
      try {
        fs.rmSync(keyFile, { force: true });
      } catch {
        // readKey writes a new one either way.
      }
      key = readKey(keyFile);
      if (conn) conn.close(1008);
      return key;
    },
    forgetTask: (taskId) => approved.delete(taskId),
  };
}
