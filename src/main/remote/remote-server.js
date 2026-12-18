// remote-server.js — the phone's way in: an HTTP server on 127.0.0.1 only; the
// cloudflared tunnel is what reaches it from outside.
//
//   GET  /app/...      the phone screens (src\remote-ui), and /ui/... the shared
//                      window modules (src\ui): static files, no data
//   GET  /open?u=      a page that opens the Nekuro app on the phone
//   POST /api/pair     { code, name } -> { deviceId, secret }   (one-time code)
//   POST /api/hello    { nonce, origin } -> { signature }        (PC identity)
//   POST /api/call     { action, args } with the device token -> the action's answer
//   GET  /api/events   WebSocket: first message { type: 'auth', token }, then events
//
// Every /api/call and the event stream need "Authorization: Bearer
// deviceId.secret" (or the auth message). Actions the PC keeps for itself
// (PC_ONLY) are refused. Failed attempts count towards the lockout.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { acceptUpgrade } from '../ws.js';
import { argumentProblem, dispatch, PC_ONLY } from '../actions.js';
import { clientAddress } from './remote-guard.js';
import { openPage } from './open-page.js';

const win = path.win32;
export const REMOTE_PORT = 18750;
const MAX_BODY = 40 * 1024 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.json': 'application/json' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('not json'));
      }
    });
    req.on('error', reject);
  });
}

function bearer(req) {
  const h = String(req.headers.authorization || '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

export function createRemoteServer({ port = REMOTE_PORT, store, codes, lockout, getController, uiDirs, allowedOrigins, onConnections = () => {} }) {
  let server = null;
  const clients = new Set();

  function serveStatic(res, root, rel) {
    const target = win.resolve(root, rel.replace(/\//g, '\\') || 'index.html');
    if (!target.toLowerCase().startsWith(win.resolve(root).toLowerCase() + '\\')) return send(res, 404, 'Not found', 'text/plain');
    let data;
    try {
      data = fs.readFileSync(target);
    } catch {
      return send(res, 404, 'Not found', 'text/plain');
    }
    res.setHeader('Content-Security-Policy', CSP);
    return send(res, 200, data, TYPES[win.extname(target).toLowerCase()] || 'application/octet-stream');
  }

  async function api(req, res, route) {
    const ip = clientAddress(req);
    if (lockout.locked(ip)) return send(res, 429, { ok: false, reason: 'Too many failed attempts. Wait 10 minutes.' });
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, { ok: false, reason: 'The request is not valid JSON.' });
    }
    if (route === 'pair') {
      const problem = codes.use(body.code);
      if (problem) {
        lockout.fail(ip);
        return send(res, 403, { ok: false, reason: problem });
      }
      return send(res, 200, { ok: true, ...store.addDevice(body.name) });
    }
    if (route === 'hello') {
      const origin = String(body.origin || '');
      const nonce = String(body.nonce || '');
      if (!/^[A-Za-z0-9_-]{32,64}$/.test(nonce) || !allowedOrigins().includes(origin)) {
        return send(res, 403, { ok: false, reason: 'This PC is not reachable at that address.' });
      }
      return send(res, 200, { ok: true, signature: store.signHello(nonce, origin) });
    }
    // route === 'call'
    const device = store.checkToken(bearer(req));
    if (!device) {
      lockout.fail(ip);
      return send(res, 401, { ok: false, reason: 'This phone is not paired, or it was removed. Pair it again from the PC.' });
    }
    store.touch(device.id);
    const action = body.action;
    const args = Array.isArray(body.args) ? body.args : [];
    if (typeof action !== 'string') return send(res, 400, { ok: false, reason: 'The action is not text.' });
    if (PC_ONLY.has(action)) return send(res, 403, { ok: false, reason: 'Only the PC can do that.' });
    const problem = argumentProblem(action, args);
    if (problem) return send(res, 400, { ok: false, reason: problem });
    try {
      const result = await dispatch(getController(), action, args);
      return send(res, 200, result === undefined ? { ok: true } : result);
    } catch (err) {
      return send(res, 500, { ok: false, reason: err && err.message ? err.message : String(err) });
    }
  }

  function onRequest(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method === 'POST' && (p === '/api/pair' || p === '/api/hello' || p === '/api/call')) {
      api(req, res, p.slice(5)).catch(() => send(res, 500, { ok: false, reason: 'The PC could not answer.' }));
      return;
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed', 'text/plain');
    if (p === '/' || p === '/app') {
      res.setHeader('Location', '/app/');
      return send(res, 302, '', 'text/plain');
    }
    if (p === '/open') return send(res, 200, openPage(url.searchParams.get('u') || '', url.searchParams.get('pair') || ''), 'text/html; charset=utf-8');
    if (p.startsWith('/app/')) return serveStatic(res, uiDirs.app, decodeURIComponent(p.slice(5)));
    if (p.startsWith('/ui/')) return serveStatic(res, uiDirs.ui, decodeURIComponent(p.slice(4)));
    return send(res, 404, 'Not found', 'text/plain');
  }

  function onUpgrade(req, socket) {
    const url = new URL(req.url, 'http://localhost');
    const ip = clientAddress(req);
    if (url.pathname !== '/api/events' || lockout.locked(ip)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const conn = acceptUpgrade(req, socket);
    if (!conn) return;
    let device = null;
    const timer = setTimeout(() => {
      if (!device) conn.close(1008);
    }, 10000);
    conn.on('message', (text) => {
      if (device) return;
      let msg = null;
      try {
        msg = JSON.parse(text);
      } catch {
        msg = null;
      }
      device = msg && msg.type === 'auth' ? store.checkToken(String(msg.token || '')) : null;
      if (!device) {
        lockout.fail(ip);
        conn.send(JSON.stringify({ type: 'refused', reason: 'This phone is not paired, or it was removed.' }));
        conn.close(1008);
        return;
      }
      clearTimeout(timer);
      store.touch(device.id);
      conn.deviceId = device.id;
      clients.add(conn);
      onConnections(clients.size);
      conn.send(JSON.stringify({ type: 'welcome' }));
    });
    conn.on('close', () => {
      clearTimeout(timer);
      if (clients.delete(conn)) onConnections(clients.size);
    });
  }

  return {
    start() {
      if (server) return Promise.resolve();
      server = http.createServer(onRequest);
      server.on('upgrade', onUpgrade);
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve());
      });
    },
    stop() {
      for (const c of clients) c.close(1001);
      clients.clear();
      onConnections(0);
      if (server) server.close();
      server = null;
    },
    broadcast(event) {
      const text = JSON.stringify({ type: 'event', event });
      for (const c of clients) c.send(text);
    },
    // A removed phone loses its open connection at once.
    dropDevice(id) {
      for (const c of clients) if (c.deviceId === id) c.close(1008);
    },
    connections: () => clients.size,
    address: () => (server ? server.address() : null),
    port,
  };
}
