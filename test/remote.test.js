// Remote control: the store (keys, phones), the pairing code and lockout, and
// the server over real HTTP and WebSocket on a random port, with a fake
// controller. Temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { openRemoteStore, SIGN_PREFIX } from '../src/main/remote/remote-store.js';
import { createPairingCodes, createLockout } from '../src/main/remote/remote-guard.js';
import { createRemoteServer } from '../src/main/remote/remote-server.js';
import { openPage } from '../src/main/remote/open-page.js';

const win = path.win32;
const BASE = fs.mkdtempSync(win.join(os.tmpdir(), 'remote-test-'));
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

// The phone's side of the identity check, as the Android app does it.
function phoneVerifies(pointB64url, nonce, origin, signatureB64) {
  const der = Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), Buffer.from(pointB64url, 'base64url')]);
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  return verify('sha256', Buffer.from(`${SIGN_PREFIX}${nonce}|${origin}`, 'utf8'), { key, dsaEncoding: 'der' }, Buffer.from(signatureB64, 'base64'));
}

test('the store: a stable identity key, phones by token, removal, and damage starts over', () => {
  const dir = win.join(BASE, 'store');
  const a = openRemoteStore({ dataDir: dir });
  const b = openRemoteStore({ dataDir: dir });
  assert.equal(a.publicKey(), b.publicKey());
  assert.equal(Buffer.from(a.publicKey(), 'base64url').length, 65);
  const nonce = randomBytes(32).toString('base64url');
  assert.ok(phoneVerifies(a.publicKey(), nonce, 'https://x.trycloudflare.com', a.signHello(nonce, 'https://x.trycloudflare.com')));
  assert.ok(!phoneVerifies(a.publicKey(), nonce, 'https://evil.example', a.signHello(nonce, 'https://x.trycloudflare.com')));
  const { deviceId, secret } = a.addDevice('Pixel');
  assert.equal(openRemoteStore({ dataDir: dir }).checkToken(`${deviceId}.${secret}`).name, 'Pixel');
  assert.equal(a.checkToken(`${deviceId}.${secret}x`), null);
  assert.equal(a.checkToken('nonsense'), null);
  assert.ok(!fs.readFileSync(win.join(dir, 'remote.json'), 'utf8').includes(secret), 'the secret itself was stored');
  assert.equal(a.removeDevice(deviceId), true);
  assert.equal(a.checkToken(`${deviceId}.${secret}`), null);
  fs.writeFileSync(win.join(dir, 'remote.json'), '{ broken');
  const c = openRemoteStore({ dataDir: dir });
  assert.deepEqual(c.listDevices(), []);
  assert.ok(fs.existsSync(win.join(dir, 'remote.broken.json')));
});

test('pairing codes: once, 5 minutes, 5 wrong tries; the lockout after 10 failures', () => {
  let t = 0;
  const codes = createPairingCodes({ now: () => t });
  assert.match(codes.use('x'), /No pairing is open/);
  const { code } = codes.issue();
  assert.equal(codes.use(code), null);
  assert.match(codes.use(code), /No pairing is open/);
  const second = codes.issue().code;
  t += 5 * 60 * 1000 + 1;
  assert.match(codes.use(second), /expired/);
  const third = codes.issue().code;
  for (let i = 0; i < 5; i++) assert.match(codes.use('wrong'), /wrong|No pairing/);
  assert.match(codes.use(third), /No pairing is open/);
  const lock = createLockout({ now: () => t });
  for (let i = 0; i < 9; i++) lock.fail('1.2.3.4');
  assert.equal(lock.locked('1.2.3.4'), false);
  lock.fail('1.2.3.4');
  assert.equal(lock.locked('1.2.3.4'), true);
  assert.equal(lock.locked('5.6.7.8'), false);
  t += 10 * 60 * 1000 + 1;
  assert.equal(lock.locked('1.2.3.4'), false);
});

test('the server: pair, prove the PC, call actions with the token, refuse PC-only ones, stream events', async () => {
  const dir = win.join(BASE, 'server');
  const store = openRemoteStore({ dataDir: dir });
  const codes = createPairingCodes();
  const calls = [];
  const controller = {
    getState: async () => ({ folders: [], tasks: [], model: 'ready' }),
    stop: async (id) => { calls.push(['stop', id]); return { ok: true }; },
    setPreferences: async () => { calls.push(['setPreferences']); return { ok: true }; },
  };
  const uiApp = win.join(dir, 'app'); fs.mkdirSync(uiApp, { recursive: true }); fs.writeFileSync(win.join(uiApp, 'index.html'), '<p>phone</p>');
  const server = createRemoteServer({ port: 0, store, codes, lockout: createLockout(), getController: () => controller, uiDirs: { app: uiApp, ui: uiApp }, allowedOrigins: () => ['https://pc.trycloudflare.com'] });
  await server.start();
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, token) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  assert.equal((await post('/api/pair', { code: 'guess', name: 'x' })).status, 403);
  const { code } = codes.issue();
  const paired = await (await post('/api/pair', { code, name: 'My phone' })).json();
  assert.equal(paired.ok, true);
  const token = `${paired.deviceId}.${paired.secret}`;

  const nonce = randomBytes(32).toString('base64url');
  const hello = await (await post('/api/hello', { nonce, origin: 'https://pc.trycloudflare.com' })).json();
  assert.ok(phoneVerifies(store.publicKey(), nonce, 'https://pc.trycloudflare.com', hello.signature));
  assert.equal((await post('/api/hello', { nonce, origin: 'https://evil.example' })).status, 403);

  assert.equal((await post('/api/call', { action: 'getState', args: [] })).status, 401);
  const state = await (await post('/api/call', { action: 'getState', args: [] }, token)).json();
  assert.equal(state.model, 'ready');
  assert.equal((await post('/api/call', { action: 'setPreferences', args: [{ fullAccess: true }] }, token)).status, 403);
  assert.equal((await post('/api/call', { action: 'addFolder', args: [{}] }, token)).status, 403);
  assert.equal((await post('/api/call', { action: 'stop', args: [5] }, token)).status, 400);
  assert.equal((await (await post('/api/call', { action: 'stop', args: ['t1'] }, token)).json()).ok, true);
  assert.deepEqual(calls, [['stop', 't1']]);

  assert.equal((await fetch(`${base}/app/`)).status, 200);
  assert.equal((await fetch(`${base}/app/..%5C..%5Cremote.json`)).status, 404);

  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/events`);
  const got = [];
  ws.onmessage = (e) => got.push(JSON.parse(e.data));
  await new Promise((ok) => { ws.onopen = ok; });
  ws.send(JSON.stringify({ type: 'auth', token }));
  const until = async (fn) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20)); };
  await until(() => got.some((m) => m.type === 'welcome'));
  server.broadcast({ type: 'task-end', taskId: 't1' });
  await until(() => got.some((m) => m.type === 'event'));
  assert.deepEqual(got.find((m) => m.type === 'event').event, { type: 'task-end', taskId: 't1' });
  assert.equal(server.connections(), 1);
  store.removeDevice(paired.deviceId);
  server.dropDevice(paired.deviceId);
  await until(() => server.connections() === 0);
  assert.equal(server.connections(), 0);
  ws.close();
  server.stop();
});

test('the open page builds an intent link and refuses odd addresses', () => {
  const page = openPage('https://abc-def.trycloudflare.com', '');
  assert.match(page, /intent:\/\/open\?u=https%3A%2F%2Fabc-def\.trycloudflare\.com#Intent;scheme=localagent;package=com\.localai\.localagent;end/);
  assert.doesNotMatch(openPage('javascript:alert(1)', ''), /intent:/);
  assert.match(openPage('', 'localagent://pair?u=https%3A%2F%2Fa.trycloudflare.com&c=abc&k=def'), /Pair your phone/);
});
