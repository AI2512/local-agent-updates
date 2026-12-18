// The Telegram bot with a fake Telegram: the token check, waiting for /start,
// remembering only that chat, and the messages and file it sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTelegram } from '../src/main/remote/telegram.js';

function memoryStore() {
  let t = { token: '', chatId: null };
  return { telegram: () => ({ ...t }), setTelegram: (patch) => { t = { ...t, ...patch }; return { ...t }; } };
}

function fakeTelegram(updates) {
  const sent = [];
  const queue = [...updates];
  const fetch = async (url, init) => {
    const method = url.split('/').pop();
    sent.push({ method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const reply = (result) => ({ status: 200, json: async () => ({ ok: true, result }) });
    if (method === 'getMe') return url.includes(':BAD') ? { status: 401, json: async () => ({ ok: false, description: 'Unauthorized' }) } : reply({ username: 'my_agent_bot' });
    if (method === 'getUpdates') {
      const body = JSON.parse(init.body);
      if (body.timeout === 0) return reply([]);
      if (queue.length) return reply([queue.shift()]);
      // Like Telegram's long poll: nothing new takes a moment.
      await new Promise((r) => setTimeout(r, 30));
      return reply([]);
    }
    return reply({});
  };
  return { fetch, sent };
}

const TOKEN = '1234567:AAbbccddeeffgghhiijjkkllmmnnooppqq';

test('a bad-looking token and a refused token are reported plainly', async () => {
  const { fetch } = fakeTelegram([]);
  const tg = createTelegram({ store: memoryStore(), fetch });
  assert.match((await tg.connect('hello')).reason, /does not look like a bot token/);
  assert.match((await tg.connect('1234567:BAD' + 'a'.repeat(30), { waitMs: 1000 })).reason, /refused the token/);
});

test('connect waits for /start in a private chat, remembers only that chat, then messages and files go there', async () => {
  const { fetch, sent } = fakeTelegram([
    { update_id: 1, message: { text: 'hi', chat: { id: 5, type: 'private' } } },
    { update_id: 2, message: { text: '/start', chat: { id: 99, type: 'group' } } },
    { update_id: 3, message: { text: '/start', chat: { id: 42, type: 'private' } } },
  ]);
  const store = memoryStore();
  const tg = createTelegram({ store, fetch });
  const result = await tg.connect(TOKEN, { waitMs: 5000 });
  assert.equal(result.ok, true, result.reason);
  assert.equal(store.telegram().chatId, 42);
  assert.equal(tg.ready(), true);
  assert.equal(await tg.say('Your PC is online'), true);
  const message = sent.filter((s) => s.method === 'sendMessage').at(-1);
  assert.equal(message.body.chat_id, 42);
  assert.equal(message.body.text, 'Your PC is online');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tg-')), 'Nekuro.apk');
  fs.writeFileSync(file, 'APK');
  assert.equal((await tg.sendFile(file, 'the app')).ok, true);
  const doc = sent.find((s) => s.method === 'sendDocument');
  assert.ok(doc.body instanceof FormData);
  assert.equal(doc.body.get('chat_id'), '42');
  tg.disconnect();
  assert.equal(tg.ready(), false);
  assert.equal(await tg.say('nobody'), false);
});

test('listen: the first private message names the chat, other chats are ignored, commands reach the app', async () => {
  const { fetch } = fakeTelegram([
    { update_id: 10, message: { text: 'hello', chat: { id: 7, type: 'private' } } },
    { update_id: 11, message: { text: '/link', chat: { id: 8, type: 'private' } } },
    { update_id: 12, message: { text: '/pair@my_agent_bot', chat: { id: 7, type: 'private' } } },
  ]);
  const store = memoryStore();
  store.setTelegram({ token: TOKEN });
  const tg = createTelegram({ store, fetch });
  const commands = [];
  tg.listen(async (c) => { commands.push(c); });
  const t0 = Date.now();
  while (commands.length < 2 && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
  tg.stopListening();
  assert.equal(store.telegram().chatId, 7);
  assert.deepEqual(commands, ['/start', '/pair']);
});
