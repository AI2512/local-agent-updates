// telegram.js — the person's own Telegram bot (made with @BotFather).
//
// connect(token): checks the token (getMe), then waits up to two minutes for
// the person to send /start to the bot, and remembers that one chat. After
// that the bot only ever writes to that chat: the PC's new address, pairing
// links, "task done" and "waiting for your OK" notes, and the APK file.

import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.telegram.org';

export function createTelegram({ store, fetch = globalThis.fetch }) {
  let connecting = null;

  async function call(method, body, token = store.telegram().token) {
    if (!token) throw new Error('No Telegram bot is set up.');
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(data.description || `Telegram answered ${res.status}.`);
    return data.result;
  }

  async function connect(token, { waitMs = 120000, onWaiting = () => {} } = {}) {
    if (typeof token !== 'string' || !/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token.trim())) {
      return { ok: false, reason: 'That does not look like a bot token. It looks like 123456789:AA… and comes from @BotFather.' };
    }
    token = token.trim();
    let me;
    try {
      me = await call('getMe', {}, token);
    } catch (err) {
      return { ok: false, reason: `Telegram refused the token: ${err.message}` };
    }
    onWaiting(me.username);
    // Skip anything sent before now, then wait for /start.
    let offset = 0;
    try {
      const old = await call('getUpdates', { timeout: 0 }, token);
      if (old.length) offset = old[old.length - 1].update_id + 1;
    } catch {
      offset = 0;
    }
    const end = Date.now() + waitMs;
    while (Date.now() < end) {
      let updates = [];
      try {
        updates = await call('getUpdates', { offset, timeout: 20, allowed_updates: ['message'] }, token);
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      for (const u of updates) {
        offset = u.update_id + 1;
        const m = u.message;
        if (m && typeof m.text === 'string' && m.text.trim().startsWith('/start') && m.chat && m.chat.type === 'private') {
          store.setTelegram({ token, chatId: m.chat.id, bot: me.username });
          await call('getUpdates', { offset, timeout: 0 }, token).catch(() => {});
          await call('sendMessage', { chat_id: m.chat.id, text: 'Nekuro is connected. I will send your PC\'s address here when remote control is on.' }, token).catch(() => {});
          return { ok: true, bot: me.username };
        }
      }
    }
    return { ok: false, reason: `No /start reached @${me.username} in time. Open the bot in Telegram, send /start, and try again.` };
  }

  function ready() {
    const t = store.telegram();
    return Boolean(t.token && t.chatId);
  }

  async function say(text, extra = {}) {
    if (!ready()) return false;
    try {
      await call('sendMessage', { chat_id: store.telegram().chatId, text, disable_web_page_preview: true, ...extra });
      return true;
    } catch {
      return false;
    }
  }

  async function sendFile(file, caption) {
    if (!ready()) return { ok: false, reason: 'Set up the Telegram bot first.' };
    const t = store.telegram();
    const form = new FormData();
    form.append('chat_id', String(t.chatId));
    form.append('caption', caption);
    form.append('document', new Blob([fs.readFileSync(file)]), path.basename(file));
    const res = await fetch(`${API}/bot${t.token}/sendDocument`, { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    return data.ok ? { ok: true } : { ok: false, reason: data.description || `Telegram answered ${res.status}.` };
  }

  // While remote control is on: commands from the person's own chat. With a
  // token but no chat yet, the first private message names the chat.
  let listening = false;
  async function listen(onCommand) {
    if (listening) return;
    listening = true;
    let offset = 0;
    await call('setMyCommands', {
      commands: [
        { command: 'link', description: 'The address of your PC now' },
        { command: 'pair', description: 'Pair a phone (works once, 5 minutes)' },
        { command: 'app', description: 'Get the Android app' },
        { command: 'screenoff', description: 'Turn the PC screen black (Qwen keeps working)' },
      ],
    }).catch(() => {});
    while (listening) {
      if (connecting || !store.telegram().token) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      let updates = [];
      try {
        updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      } catch {
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      for (const u of updates) {
        offset = u.update_id + 1;
        const m = u.message;
        if (!m || !m.chat || m.chat.type !== 'private' || typeof m.text !== 'string') continue;
        const t = store.telegram();
        if (!t.chatId) {
          store.setTelegram({ chatId: m.chat.id });
          await onCommand('/start');
          continue;
        }
        if (m.chat.id !== t.chatId) continue;
        await onCommand(m.text.trim().split(/\s+/)[0].toLowerCase().replace(/@.*$/, ''));
      }
    }
  }

  return {
    listen,
    stopListening: () => {
      listening = false;
    },
    connect(token, options) {
      if (connecting) return connecting;
      connecting = connect(token, options).finally(() => {
        connecting = null;
      });
      return connecting;
    },
    ready,
    say,
    sendFile,
    disconnect: () => store.setTelegram({ token: '', chatId: null, bot: '' }),
    info: () => {
      const t = store.telegram();
      return { ready: ready(), bot: t.bot || '', waiting: Boolean(connecting) };
    },
  };
}
