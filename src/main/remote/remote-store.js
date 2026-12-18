// remote-store.js — what remote control keeps in dataDir\remote.json:
//   - the PC's identity key (ECDSA P-256): the phone records its public half at
//     pairing and checks a signature with it before it sends anything secret;
//   - the paired phones: an id, a name and the SHA-256 of each phone's secret
//     (the secret itself is never stored on the PC);
//   - the Telegram bot token and the one chat it talks to.
// A damaged file is renamed to remote.broken.json and starts over with no
// phones paired: damage never grants access.

import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual } from 'node:crypto';

const win = path.win32;
export const SIGN_PREFIX = 'localagent-hello|';

function sha(text) {
  return createHash('sha256').update(text).digest('hex');
}

function newKey() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function openRemoteStore({ dataDir, now = () => Date.now() }) {
  const file = win.join(dataDir, 'remote.json');
  let data = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isPlainObject(parsed) || !isPlainObject(parsed.pcKey) || typeof parsed.pcKey.privatePem !== 'string' || !Array.isArray(parsed.devices)) {
      throw new Error('damaged');
    }
    createPrivateKey(parsed.pcKey.privatePem);
    data = parsed;
  } catch (err) {
    if (fs.existsSync(file) && err && err.code !== 'ENOENT') {
      try {
        fs.renameSync(file, win.join(dataDir, 'remote.broken.json'));
      } catch {
        // Starting over either way.
      }
    }
    data = null;
  }
  if (!data) data = { pcKey: newKey(), devices: [], telegram: { token: '', chatId: null } };
  if (!isPlainObject(data.telegram)) data.telegram = { token: '', chatId: null };

  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  }
  if (!fs.existsSync(file)) save();

  const privateKey = createPrivateKey(data.pcKey.privatePem);
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);

  return {
    // The uncompressed public point, base64url: the "k" of the pairing link.
    publicKey: () => point.toString('base64url'),
    // DER ECDSA-SHA256 signature, standard base64, of "localagent-hello|nonce|origin".
    signHello: (nonce, origin) => sign('sha256', Buffer.from(`${SIGN_PREFIX}${nonce}|${origin}`, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64'),
    addDevice(name) {
      const deviceId = randomBytes(12).toString('hex');
      const secret = randomBytes(32).toString('base64url');
      data.devices.push({ id: deviceId, name: String(name || 'Phone').slice(0, 80), hash: sha(secret), created: now(), lastSeen: null });
      save();
      return { deviceId, secret };
    },
    // token "deviceId.secret" -> the device, or null.
    checkToken(token) {
      if (typeof token !== 'string') return null;
      const dot = token.indexOf('.');
      if (dot < 1) return null;
      const id = token.slice(0, dot);
      const device = data.devices.find((d) => d.id === id);
      if (!device) return null;
      const given = Buffer.from(sha(token.slice(dot + 1)), 'hex');
      const known = Buffer.from(device.hash, 'hex');
      return given.length === known.length && timingSafeEqual(given, known) ? device : null;
    },
    touch(id) {
      const device = data.devices.find((d) => d.id === id);
      if (device && (!device.lastSeen || now() - device.lastSeen > 60000)) {
        device.lastSeen = now();
        save();
      }
    },
    listDevices: () => data.devices.map((d) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen })),
    removeDevice(id) {
      const before = data.devices.length;
      data.devices = data.devices.filter((d) => d.id !== id);
      if (data.devices.length !== before) save();
      return data.devices.length !== before;
    },
    telegram: () => ({ ...data.telegram }),
    setTelegram(patch) {
      data.telegram = { ...data.telegram, ...patch };
      save();
      return { ...data.telegram };
    },
  };
}
