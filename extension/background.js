// background.js — Nekuro.
//
// Connects to Nekuro on this PC (ws://127.0.0.1:18751/ext) with the key
// from the options page, and runs Qwen's browser requests in a window and tab
// of its own (tab group "Qwen"). It never reads or touches other windows or
// tabs. Which sites Qwen may use is decided in Nekuro: the person
// approves each site there before the request reaches this extension.
//
// Downloads: a download counts as Qwen's when its address is one he opened or a
// link he clicked in the last 2 minutes, or its referrer is his tab's page.
// It is saved under Downloads\Qwen\ and, when done, Nekuro copies it into
// the task's folder. Every other download is left exactly as it is.

const PORT = 18751;
let ws = null;

async function setStatus(text) {
  await chrome.storage.local.set({ status: text, statusAt: Date.now() });
}

async function getKey() {
  const { key } = await chrome.storage.local.get('key');
  return typeof key === 'string' ? key.trim() : '';
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  const key = await getKey();
  if (!key) {
    await setStatus('No key yet. Paste the key from Nekuro (Settings, What Qwen may do, Use the web) and save.');
    return;
  }
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ext`);
  ws = socket;
  socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', key, version: chrome.runtime.getManifest().version }));
  socket.onmessage = (event) => {
    let msg = null;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handle(socket, msg);
  };
  socket.onclose = () => {
    if (ws === socket) ws = null;
    setStatus('Not connected. Is Nekuro running with web access on?');
  };
  socket.onerror = () => {};
}

chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => connect());
chrome.runtime.onStartup.addListener(() => connect());
chrome.runtime.onInstalled.addListener(() => connect());
chrome.storage.onChanged.addListener((changes) => {
  if (changes.key) {
    if (ws) ws.close();
    ws = null;
    connect();
  }
});
connect();

function reply(socket, id, ok, value) {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(ok ? { type: 'result', id, ok: true, result: value } : { type: 'result', id, ok: false, error: value }));
}

async function handle(socket, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'welcome') {
    await setStatus('Connected to Nekuro.');
    await flushOutbox();
    return;
  }
  if (msg.type === 'refused') {
    await setStatus(msg.reason || 'Nekuro refused the key.');
    socket.close();
    return;
  }
  if (msg.type === 'ping') {
    socket.send(JSON.stringify({ type: 'pong' }));
    return;
  }
  if (msg.type !== 'call') return;
  try {
    reply(socket, msg.id, true, await run(msg.op, msg.args || {}));
  } catch (err) {
    reply(socket, msg.id, false, String(err && err.message ? err.message : err));
  }
}

// ---------------------------------------------------------------- the Qwen tab

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function qwenTab() {
  const saved = await chrome.storage.session.get(['tabId', 'windowId']);
  if (typeof saved.tabId === 'number') {
    try {
      return await chrome.tabs.get(saved.tabId);
    } catch {
      // The person closed it: a new one below.
    }
  }
  const created = await chrome.windows.create({ url: 'about:blank', focused: false, width: 1200, height: 900 });
  const tabId = created.tabs[0].id;
  await chrome.storage.session.set({ tabId, windowId: created.id });
  try {
    const group = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: created.id } });
    await chrome.tabGroups.update(group, { title: 'Qwen', color: 'purple' });
  } catch {
    // Tab groups are a nicety.
  }
  return chrome.tabs.get(tabId);
}

async function settle(tabId, ms = 20000) {
  const end = Date.now() + ms;
  await sleep(250);
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') {
      await sleep(500);
      return;
    }
    await sleep(200);
  }
}

// Qwen's own trail of pages. Chromium skips history entries that no real
// click made, so "back" walks this trail instead of the tab's history.
async function remember(url) {
  if (!/^https?:/i.test(url || '')) return;
  const { trail = [] } = await chrome.storage.session.get('trail');
  if (trail[trail.length - 1] !== url) trail.push(url);
  await chrome.storage.session.set({ trail: trail.slice(-50) });
}

async function page(op, arg) {
  const tab = await qwenTab();
  if (!/^https?:/i.test(tab.url || '')) {
    if (op === 'read') throw new Error('No page is open. Use browser_open or web_search first.');
  }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-reader.js'] });
  const [first] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (o, a) => qwenPage(o, a), // eslint-disable-line no-undef
    args: [op, arg === undefined ? null : arg],
  });
  const result = first ? first.result : null;
  if (op === 'read' && result && result.url) await remember(result.url);
  return result;
}

async function shrink(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  const scale = bitmap.width > 1280 ? 1280 / bitmap.width : 1;
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
  const bytes = new Uint8Array(await out.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

async function run(op, args) {
  const tab = await qwenTab();
  switch (op) {
    case 'url':
      return { url: tab.url || '' };
    case 'search':
      await chrome.tabs.update(tab.id, { url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(args.query)}` });
      await settle(tab.id);
      return page('ddg');
    case 'open': {
      await expect(args.url);
      const from = tab.url || '';
      const since = Date.now();
      await chrome.tabs.update(tab.id, { url: args.url });
      await settle(tab.id);
      await downloadIfStuck(args.url, from, since);
      return page('read', { part: 1 });
    }
    case 'read':
      return page('read', { part: args.part || 1 });
    case 'click': {
      const from = tab.url || '';
      const since = Date.now();
      const done = await page('clickDom', args.n);
      if (!done || !done.ok) throw new Error(`There is no element [${args.n}] on the page now. Read the page again to get fresh numbers.`);
      if (done.href) await expect(done.href);
      await sleep(400);
      await settle(tab.id);
      if (done.href) await downloadIfStuck(done.href, from, since);
      return page('read', { part: 1 });
    }
    case 'type': {
      const chosen = await page('choose', { n: args.n, value: args.text });
      if (!chosen || !chosen.ok) {
        const typed = await page('typeDom', { n: args.n, text: args.text, submit: args.submit === true });
        if (!typed || !typed.ok) {
          throw new Error(typed && typed.kind ? `Element [${args.n}] is a ${typed.kind}, not a field.` : `There is no element [${args.n}] on the page now.`);
        }
      }
      await sleep(400);
      await settle(tab.id);
      return page('read', { part: 1 });
    }
    case 'scroll':
      await page('scroll', args.direction === 'up' ? 'up' : 'down');
      await sleep(300);
      return page('read', { part: 1 });
    case 'back': {
      const { trail = [] } = await chrome.storage.session.get('trail');
      if (trail.length < 2) throw new Error('There is no earlier page to go back to.');
      trail.pop();
      const previous = trail[trail.length - 1];
      await chrome.storage.session.set({ trail });
      await chrome.tabs.update(tab.id, { url: previous });
      await settle(tab.id);
      return page('read', { part: 1 });
    }
    case 'screenshot': {
      await chrome.tabs.update(tab.id, { active: true });
      const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
      const now = await chrome.tabs.get(tab.id);
      return { url: now.url, title: now.title, image: await shrink(raw) };
    }
    default:
      throw new Error(`Unknown request ${op}.`);
  }
}

// ---------------------------------------------------------------- downloads

const EXPECT_MS = 120000;

async function expect(url) {
  const { expected = [] } = await chrome.storage.session.get('expected');
  const now = Date.now();
  const kept = expected.filter((e) => now - e.at < EXPECT_MS);
  kept.push({ url: String(url), at: now });
  await chrome.storage.session.set({ expected: kept.slice(-20) });
}

// Vivaldi does not start a download from a navigation in Qwen's window, so
// when an address he opened or a link he clicked left the tab where it was,
// and no download of it began since the action, the extension starts it itself.
async function downloadIfStuck(url, from, since) {
  if (!/^https?:/i.test(String(url)) || url === from) return;
  const tab = await qwenTab();
  if ((tab.url || '') !== from) return; // The tab went somewhere: a page, not a file.
  const recent = await chrome.downloads.search({ url, startedAfter: new Date(since - 1000).toISOString() });
  if (recent.length > 0) return;
  await expect(url);
  await chrome.downloads.download({ url });
}

async function isQwens(item) {
  const { expected = [], tabId } = await chrome.storage.session.get(['expected', 'tabId']);
  const now = Date.now();
  const urls = expected.filter((e) => now - e.at < EXPECT_MS).map((e) => e.url);
  if (urls.includes(item.url) || (item.finalUrl && urls.includes(item.finalUrl))) return true;
  if (!item.referrer || typeof tabId !== 'number') return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    return Boolean(tab.url) && tab.url === item.referrer;
  } catch {
    return false;
  }
}

function baseName(item) {
  const fromFile = String(item.filename || '').split(/[\\/]/).pop();
  if (fromFile) return fromFile;
  try {
    return decodeURIComponent(new URL(item.finalUrl || item.url).pathname.split('/').pop()) || 'download';
  } catch {
    return 'download';
  }
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  isQwens(item).then(async (mine) => {
    if (!mine) {
      suggest();
      return;
    }
    const { ours = [] } = await chrome.storage.session.get('ours');
    await chrome.storage.session.set({ ours: [...ours, item.id].slice(-50) });
    suggest({ filename: `Qwen/${baseName(item).replace(/[<>:"/\\|?*]/g, '_')}`, conflictAction: 'uniquify' });
  }, () => suggest());
  return true;
});

async function send(message) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
    return;
  }
  const { outbox = [] } = await chrome.storage.session.get('outbox');
  await chrome.storage.session.set({ outbox: [...outbox, message].slice(-20) });
  connect();
}

async function flushOutbox() {
  const { outbox = [] } = await chrome.storage.session.get('outbox');
  if (outbox.length === 0 || !ws || ws.readyState !== WebSocket.OPEN) return;
  await chrome.storage.session.set({ outbox: [] });
  for (const message of outbox) ws.send(JSON.stringify(message));
}

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || (delta.state.current !== 'complete' && delta.state.current !== 'interrupted')) return;
  const { ours = [] } = await chrome.storage.session.get('ours');
  if (!ours.includes(delta.id)) return;
  await chrome.storage.session.set({ ours: ours.filter((id) => id !== delta.id) });
  const [item] = await chrome.downloads.search({ id: delta.id });
  if (!item) return;
  const name = String(item.filename || '').split(/[\\/]/).pop() || 'download';
  if (delta.state.current === 'complete') await send({ type: 'download', path: item.filename, name });
  else await send({ type: 'download-failed', name, error: item.error || 'interrupted' });
});
