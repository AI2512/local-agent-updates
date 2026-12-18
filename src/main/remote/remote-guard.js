// remote-guard.js — the pairing code and the lockout.
//
// A pairing code is 128 random bits, valid for 5 minutes, used once, and
// refused for good after 5 wrong tries (the PC then shows a new one).
// The lockout: 10 failed attempts in a minute from one address lock that
// address out for 10 minutes. Behind the tunnel, the address is the
// CF-Connecting-IP header Cloudflare adds.

import { randomBytes, timingSafeEqual } from 'node:crypto';

export const CODE_MS = 5 * 60 * 1000;
const CODE_TRIES = 5;
const FAIL_WINDOW = 60 * 1000;
const FAIL_LIMIT = 10;
const LOCK_MS = 10 * 60 * 1000;

export function createPairingCodes({ now = () => Date.now() } = {}) {
  let current = null;
  return {
    issue() {
      current = { code: randomBytes(16).toString('base64url'), expires: now() + CODE_MS, wrong: 0 };
      return { code: current.code, expires: current.expires };
    },
    // -> null when the code is good (and is now used up), or the reason.
    use(code) {
      if (!current) return 'No pairing is open. On the PC, open Settings, Remote control, and choose Pair a phone.';
      if (now() > current.expires) {
        current = null;
        return 'The pairing code has expired. Show a new one on the PC.';
      }
      const a = Buffer.from(String(code || ''));
      const b = Buffer.from(current.code);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        current.wrong += 1;
        if (current.wrong >= CODE_TRIES) current = null;
        return 'The pairing code is wrong.';
      }
      current = null;
      return null;
    },
    cancel() {
      current = null;
    },
    active: () => Boolean(current && now() <= current.expires),
  };
}

export function createLockout({ now = () => Date.now() } = {}) {
  const fails = new Map(); // ip -> { times: [], lockedUntil }
  return {
    locked(ip) {
      const entry = fails.get(ip);
      return Boolean(entry && entry.lockedUntil && now() < entry.lockedUntil);
    },
    fail(ip) {
      const t = now();
      const entry = fails.get(ip) || { times: [], lockedUntil: 0 };
      entry.times = entry.times.filter((x) => t - x < FAIL_WINDOW);
      entry.times.push(t);
      if (entry.times.length >= FAIL_LIMIT) {
        entry.lockedUntil = t + LOCK_MS;
        entry.times = [];
      }
      fails.set(ip, entry);
      if (fails.size > 5000) fails.clear();
    },
  };
}

export function clientAddress(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf !== '') return cf;
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
}
