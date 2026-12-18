// own-browser.js — Qwen's own browser: a window of its own that the person can
// watch, with a session partition that is never logged in to the person's
// accounts. It implements the web backend the web tools call:
//   search(query, ctx) open(url, ctx) read(part, ctx) click(n, ctx)
//   type(n, text, submit, ctx) scroll(direction, ctx) back(ctx) screenshot(ctx)
// Pages are read by page-reader.js in an isolated world, so the page's own
// scripts cannot see or change the reader.
//
// Downloads: saved into <folder>\downloads\ without asking when the task's
// folder has edit access (downloads.js); anything else is cancelled.

import { BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { deliverDownload, safeName } from './downloads.js';
import { builtWithText, connectionText, readMarks } from '../../core/site-facts.js';

const win = path.win32;
const PARTITION = 'persist:qwen-browser';
const WORLD = 4242;
const LOAD_MS = 20000;
// A page that never answers must not hold the task: a script waits at most
// SCRIPT_MS, a screenshot SHOT_MS.
const SCRIPT_MS = 30000;
const SHOT_MS = 15000;
const FACTS_MS = 1500;
const NO_PAGE = 'No page is open in the browser: it was closed or restarted since you last used it. Open the page again with browser_open or web_search.';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, message) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function sizeText(bytes) {
  if (!bytes || bytes < 0) return 'unknown size';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function createOwnBrowser({ readerSource, stagingDir }) {
  let window = null;
  let lastCtx = null;
  let notes = [];
  let downloadsWired = false;
  let answer = null; // how the site answered the last page: { url, status, headers }
  const told = new Set(); // "task site": its facts are given once in a task

  function wireDownloads(ses) {
    if (downloadsWired) return;
    downloadsWired = true;
    ses.on('will-download', (_event, item) => {
      const ctx = lastCtx;
      const name = safeName(item.getFilename());
      // The save path must be set right here, or Electron opens a save dialog:
      // the file goes to a staging folder first and is copied in when done.
      fs.mkdirSync(stagingDir, { recursive: true });
      const staged = win.join(stagingDir, `${randomUUID()}-${name}`);
      item.setSavePath(staged);
      if (!ctx || !ctx.folder || ctx.folder.access !== 'edit') {
        item.cancel();
        notes.push(`A download (${name}) was cancelled: downloads are saved only into a folder with edit access.`);
        return;
      }
      notes.push(`Downloading ${name} (${sizeText(item.getTotalBytes())}) into downloads\\ in the folder.`);
      item.once('done', (_e, state) => {
        if (state !== 'completed') {
          notes.push(`The download of ${name} did not finish (${state}).`);
          return;
        }
        const saved = deliverDownload(staged, ctx.folder.path, name);
        notes.push(saved.ok ? `Downloaded ${name} into the folder as ${saved.relPath}.` : `The download of ${name} could not be saved into the folder: ${saved.reason}`);
      });
    });
  }

  function ensure() {
    if (window && !window.isDestroyed()) return window;
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    wireDownloads(ses);
    // Only listened to: no page waits for this, and nothing is changed.
    ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (details) => {
      if (details.resourceType === 'mainFrame') answer = { url: details.url, status: details.statusCode, headers: details.responseHeaders };
    });
    window = new BrowserWindow({
      width: 1180,
      height: 860,
      title: "Qwen's browser",
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
        // Windows reports a covered window as hidden, and a hidden page takes no
        // clicks, no keys and no screenshots. His browser is nearly always behind
        // something: the person's windows, or the black screen at night.
        backgroundThrottling: false,
      },
    });
    // Pop-ups open in the same window, and only web pages.
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) window.loadURL(url).catch(() => {});
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (!/^(https?:|about:blank)/i.test(url)) event.preventDefault();
    });
    window.on('closed', () => {
      window = null;
    });
    window.showInactive();
    return window;
  }

  function settle(wc, ms = LOAD_MS) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        wc.removeListener('did-stop-loading', onStop);
        resolve();
      };
      const onStop = () => setTimeout(finish, 600);
      const timer = setTimeout(finish, ms);
      wc.on('did-stop-loading', onStop);
      if (!wc.isLoading()) setTimeout(finish, 400);
    });
  }

  function needPage(w) {
    const url = w.webContents.getURL();
    if (!url || url === 'about:blank') throw new Error(NO_PAGE);
    return url;
  }

  async function run(op, arg) {
    const w = ensure();
    // A window that never opened a page never runs a script: Electron waits
    // for a load that never comes. That held a task for a whole night.
    if (!w.webContents.getURL()) throw new Error(NO_PAGE);
    const code = `${readerSource}\n;qwenPage(${JSON.stringify(op)}, ${JSON.stringify(arg === undefined ? null : arg)});`;
    return withTimeout(
      w.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]),
      SCRIPT_MS,
      `The page did not answer in ${SCRIPT_MS / 1000} seconds: it may be busy or showing a dialog. Open it again with browser_open, or use another page.`,
    );
  }

  function takeNotes() {
    const text = notes.join(' ');
    notes = [];
    return text;
  }

  // What the site says about itself, with its first page in a task (site-facts.js).
  async function siteFacts(url) {
    const site = new URL(url).origin;
    const key = `${lastCtx ? lastCtx.taskId : ''} ${site}`;
    if (answer === null || new URL(answer.url).origin !== site) return {};
    // A page that is not there says so each time, or a "not found" page passes for a real one.
    if (told.has(key)) return answer.status >= 400 && answer.url.split('#')[0] === url.split('#')[0] ? { connection: `status ${answer.status}` } : {};
    const { webContents } = ensure();
    const [found, marks] = await Promise.all([
      withTimeout(webContents.session.resolveHost(new URL(url).hostname), FACTS_MS, 'late').catch(() => null),
      withTimeout(webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${readMarks})()` }]), FACTS_MS, 'late').catch(() => []),
    ]);
    told.add(key);
    const places = found ? found.endpoints.map((e) => e.address) : [];
    return { connection: connectionText({ ...answer, address: places.find((a) => a.includes('.')) || places[0] || '' }), builtWith: builtWithText(marks) };
  }

  async function page(part = 1) {
    const url = needPage(ensure());
    const result = await run('read', { part });
    const facts = await siteFacts(url).catch(() => ({}));
    return { ...result, ...facts, note: takeNotes() };
  }

  async function load(url) {
    const w = ensure();
    let failure = null;
    w.webContents.loadURL(url).catch((err) => {
      failure = err;
    });
    await sleep(100);
    await settle(w.webContents);
    if (failure && !/ERR_ABORTED/.test(String(failure.message || failure))) {
      const code = String(failure.code || failure.message || failure).replace(/^.*?(ERR_[A-Z_]+).*$/s, '$1');
      throw new Error(`The page could not be opened (${code}).`);
    }
  }

  async function afterAction() {
    const w = ensure();
    await sleep(350);
    if (w.webContents.isLoading()) await settle(w.webContents);
    else await sleep(300);
  }

  return {
    async search(query, ctx) {
      lastCtx = ctx;
      await load(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
      const found = await run('ddg');
      return { results: found && Array.isArray(found.results) ? found.results : [] };
    },
    async open(url, ctx) {
      lastCtx = ctx;
      await load(url);
      return page(1);
    },
    async read(part, ctx) {
      lastCtx = ctx;
      return page(part || 1);
    },
    async click(n, ctx) {
      lastCtx = ctx;
      needPage(ensure());
      const target = await run('target', n);
      if (!target || !target.ok) throw new Error(`There is no element [${n}] on the page now. Read the page again to get fresh numbers.`);
      const wc = ensure().webContents;
      await sleep(150);
      const before = wc.getURL();
      await run('watchClick');
      wc.sendInputEvent({ type: 'mouseMove', x: target.x, y: target.y });
      wc.sendInputEvent({ type: 'mouseDown', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      await sleep(250);
      // A minimized window takes no mouse events. When the page saw no press and
      // did not move on, the element is clicked from inside the page instead.
      if (!wc.isLoading() && wc.getURL() === before) {
        const seen = await run('sawClick');
        if (seen && seen.ok === false) await run('clickDom', n);
      }
      await afterAction();
      return page(1);
    },
    async type(n, text, submit, ctx) {
      lastCtx = ctx;
      needPage(ensure());
      const chosen = await run('choose', { n, value: text });
      const wc = ensure().webContents;
      // A minimized window takes no keys, so the page types for him.
      if ((!chosen || !chosen.ok) && ensure().isMinimized()) {
        const typed = await run('typeDom', { n, text: String(text), submit });
        if (!typed || !typed.ok) throw new Error(typed && typed.kind ? `Element [${n}] is a ${typed.kind}, not a field. Click it instead, or type into a field.` : `There is no element [${n}] on the page now. Read the page again to get fresh numbers.`);
        await afterAction();
        return page(1);
      }
      if (!chosen || !chosen.ok) {
        const focus = await run('focus', n);
        if (!focus || !focus.ok) throw new Error(`There is no element [${n}] on the page now. Read the page again to get fresh numbers.`);
        if (focus.kind !== 'field') throw new Error(`Element [${n}] is a ${focus.kind}, not a field. Click it instead, or type into a field.`);
        await withTimeout(wc.insertText(String(text)), SCRIPT_MS, `The page did not take the text in ${SCRIPT_MS / 1000} seconds. Read it again and retry.`);
      }
      if (submit) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
        wc.sendInputEvent({ type: 'char', keyCode: '\r' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      }
      await afterAction();
      return page(1);
    },
    async scroll(direction, ctx) {
      lastCtx = ctx;
      needPage(ensure());
      await run('scroll', direction === 'up' ? 'up' : 'down');
      await sleep(300);
      return page(1);
    },
    async back(ctx) {
      lastCtx = ctx;
      const wc = ensure().webContents;
      if (!wc.navigationHistory.canGoBack()) throw new Error('There is no earlier page to go back to.');
      wc.navigationHistory.goBack();
      await afterAction();
      return page(1);
    },
    async screenshot(ctx) {
      lastCtx = ctx;
      const w = ensure();
      const url = needPage(w);
      // A minimized window is not drawn: it comes up for the picture, without
      // taking the keyboard, and goes back down.
      const minimized = w.isMinimized();
      if (minimized) {
        w.showInactive();
        await sleep(500);
      }
      let image = null;
      try {
        image = await withTimeout(w.webContents.capturePage(), SHOT_MS, `No picture came in ${SHOT_MS / 1000} seconds. Read the page instead.`);
      } finally {
        if (minimized && !w.isDestroyed()) w.minimize();
      }
      if (image.isEmpty()) throw new Error('The browser window is not drawn now, so no picture could be taken. Read the page instead.');
      const size = image.getSize();
      const scaled = size.width > 1280 ? image.resize({ width: 1280 }) : image;
      return { url, title: w.webContents.getTitle(), image: `data:image/jpeg;base64,${scaled.toJPEG(75).toString('base64')}` };
    },
    show() {
      const w = ensure();
      w.show();
      w.focus();
    },
    destroy() {
      if (window && !window.isDestroyed()) window.destroy();
      window = null;
    },
  };
}
