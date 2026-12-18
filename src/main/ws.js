// ws.js — a small WebSocket server side (RFC 6455), enough for the browser
// extension and the phone: text messages, fragmentation, ping/pong and close.
// acceptUpgrade(req, socket) answers an HTTP upgrade and returns a connection:
//   conn.on('message', (text) => ...), conn.on('close', () => ...)
//   conn.send(text), conn.close(code?), conn.isOpen()

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const MAX_MESSAGE = 32 * 1024 * 1024;

function frame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  let head;
  if (data.length < 126) {
    head = Buffer.from([0x80 | opcode, data.length]);
  } else if (data.length < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(data.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([head, data]);
}

// -> the connection, or null when the request is not a valid upgrade (the
// socket gets a 400 then).
export function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || typeof key !== 'string' || key.length < 16) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const conn = new EventEmitter();
  let open = true;
  let buffer = Buffer.alloc(0);
  let pieces = [];
  let piecesLength = 0;
  let pieceOpcode = 0;

  function shut(code = 1000) {
    if (!open) return;
    open = false;
    try {
      const body = Buffer.alloc(2);
      body.writeUInt16BE(code, 0);
      socket.end(frame(0x8, body));
    } catch {
      socket.destroy();
    }
    conn.emit('close', code);
  }

  function parse() {
    while (open) {
      if (buffer.length < 2) return;
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_MESSAGE)) {
          shut(1009);
          return;
        }
        length = Number(big);
        offset = 10;
      }
      if (!masked) {
        shut(1002); // clients must mask
        return;
      }
      if (buffer.length < offset + 4 + length) return;
      const mask = buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      buffer = buffer.subarray(offset + 4 + length);

      if (opcode === 0x8) {
        shut(1000);
        return;
      }
      if (opcode === 0x9) {
        socket.write(frame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) {
        conn.emit('pong');
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        if (opcode !== 0x0) {
          pieces = [];
          piecesLength = 0;
          pieceOpcode = opcode;
        }
        pieces.push(payload);
        piecesLength += payload.length;
        if (piecesLength > MAX_MESSAGE) {
          shut(1009);
          return;
        }
        if (fin) {
          const whole = Buffer.concat(pieces);
          pieces = [];
          piecesLength = 0;
          if (pieceOpcode === 0x1) conn.emit('message', whole.toString('utf8'));
        }
        continue;
      }
      shut(1002);
      return;
    }
  }

  socket.on('data', (chunk) => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
    if (buffer.length > MAX_MESSAGE + 16) {
      shut(1009);
      return;
    }
    parse();
  });
  socket.on('close', () => {
    if (open) {
      open = false;
      conn.emit('close', 1006);
    }
  });
  socket.on('error', () => socket.destroy());

  conn.send = (text) => {
    if (!open) return false;
    socket.write(frame(0x1, text));
    return true;
  };
  conn.ping = () => {
    if (open) socket.write(frame(0x9, Buffer.alloc(0)));
  };
  conn.close = (code) => shut(code);
  conn.isOpen = () => open;
  return conn;
}
