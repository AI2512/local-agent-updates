// remote-actions.js — what the Settings dialog on the PC can do with remote
// control: see its status, pair a phone (QR code and a Telegram link), remove a
// phone, set up the Telegram bot, and send the app to the phone. All of these
// are PC-only actions (actions.js).

import fs from 'node:fs';
import path from 'node:path';
import { qrSvg } from '../../core/qr.js';

const win = path.win32;

export function remoteActions({ store, codes, telegram, server, state, appDir, announce }) {
  function apkFile() {
    for (const p of [win.join(appDir, 'src', 'phone', 'Nekuro.apk'), win.join(appDir, 'dist', 'Nekuro.apk')]) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  function pairLink() {
    if (!state.on || !state.url) return null;
    const { code, expires } = codes.issue();
    const link = `localagent://pair?u=${encodeURIComponent(state.url)}&c=${code}&k=${store.publicKey()}`;
    return { link, expires };
  }

  return {
    info: () => ({
      on: state.on,
      status: state.status,
      url: state.url,
      connections: state.connections,
      devices: store.listDevices(),
      telegram: telegram.info(),
      apk: Boolean(apkFile()),
    }),
    pairPhone() {
      const made = pairLink();
      if (!made) return { ok: false, reason: 'Turn remote control on and wait for its address first.' };
      return { ok: true, link: made.link, expires: made.expires, svg: qrSvg(made.link, { ecc: 'M', border: 4 }) };
    },
    async sendPairToTelegram() {
      if (!telegram.ready()) return { ok: false, reason: 'Set up the Telegram bot first.' };
      const made = pairLink();
      if (!made) return { ok: false, reason: 'Turn remote control on and wait for its address first.' };
      const sent = await telegram.say(`Pair your phone with Nekuro (works once, for 5 minutes). Open this on the phone that has the Nekuro app:\n${state.url}/open?pair=${encodeURIComponent(made.link)}`);
      return sent ? { ok: true } : { ok: false, reason: 'Telegram did not take the message.' };
    },
    removeDevice(id) {
      const removed = store.removeDevice(id);
      if (removed) server.dropDevice(id);
      announce();
      return removed ? { ok: true } : { ok: false, reason: 'No phone with that id is paired.' };
    },
    async telegramConnect(token) {
      const result = await telegram.connect(token, { onWaiting: () => announce() });
      announce();
      if (result.ok && state.url) telegram.say(`Your PC is online. Tap to open Nekuro:\n${state.url}/open?u=${encodeURIComponent(state.url)}`);
      return result;
    },
    telegramDisconnect() {
      telegram.disconnect();
      announce();
      return { ok: true };
    },
    async sendApk() {
      const file = apkFile();
      if (!file) return { ok: false, reason: 'The phone app has not been built yet (node scripts/build-apk.mjs).' };
      return telegram.sendFile(file, 'Nekuro for Android. Open it on your phone to install (allow installing from this source if asked).');
    },
  };
}
