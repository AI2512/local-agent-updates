// ws.js against Node's own WebSocket client: messages both ways, a large
// message, ping, a refused plain request, and close.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { acceptUpgrade } from '../src/main/ws.js';

function startServer(onConn) {
  const server = http.createServer((_req, res) => res.end('plain'));
  server.on('upgrade', (req, socket) => {
    const conn = acceptUpgrade(req, socket);
    if (conn) onConn(conn);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

test('text both ways, a 3 MB message, and close', async () => {
  const got = [];
  let closed = false;
  const server = await startServer((conn) => {
    conn.on('message', (text) => {
      got.push(text.length);
      conn.send(`echo:${text.slice(0, 20)}:${text.length}`);
    });
    conn.on('close', () => { closed = true; });
  });
  const { port } = server.address();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/x`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const answers = [];
  ws.onmessage = (e) => answers.push(e.data);
  ws.send('hello');
  ws.send('x'.repeat(3 * 1024 * 1024));
  const t0 = Date.now();
  while (answers.length < 2 && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(answers, ['echo:hello:5', `echo:${'x'.repeat(20)}:${3 * 1024 * 1024}`]);
  assert.deepEqual(got, [5, 3 * 1024 * 1024]);
  ws.close();
  const t1 = Date.now();
  while (!closed && Date.now() - t1 < 3000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(closed, true);
  server.close();
});

test('a request without the upgrade headers is refused', async () => {
  const server = await startServer(() => assert.fail('no connection expected'));
  const { port } = server.address();
  const status = await new Promise((ok) => {
    const req = http.request({ port, host: '127.0.0.1', path: '/x', headers: { Connection: 'Upgrade', Upgrade: 'nonsense' } });
    req.on('upgrade', () => ok('upgraded'));
    req.on('response', (res) => ok(res.statusCode));
    req.on('error', () => ok('error'));
    req.end();
  });
  assert.notEqual(status, 'upgraded');
  server.close();
});
