// remote-settings.js — the Phone page of Settings: the switch, its status,
// pairing a phone (QR code, or a link sent to Telegram), the paired phones and
// the Telegram bot. It refreshes every two seconds while it is open.

import { button, card, el, row, switchRow } from './settings-parts.js';

function when(ms) {
  if (!ms) return 'never';
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
}

export function phonePage({ agent }) {
  return async ({ page, state, save, fail }) => {
    const prefs = state.preferences || {};
    const status = el('p', 'set-about remote-status');
    const more = el('div', 'settings-page');

    const main = switchRow(card(page), {
      name: 'Control Qwen from my phone', on: prefs.remoteControl === true,
      change: async (on) => {
        const saved = await save({ remoteControl: on });
        if (saved) await render();
        return saved;
      },
      about: 'See your tasks, write to him and approve from anywhere.',
      more: 'This PC gets a new private web address through Cloudflare each time this starts. Only phones you paired can use it. While it is on, the PC and its screen stay awake, and closing the window keeps Nekuro next to the clock.',
    });
    main.root.append(status);
    page.append(more);

    // ---------------------------------------------------------------- the phones
    const phones = card(more, 'Your phones');
    const pairBox = el('div', 'remote-pair');
    const show = (...nodes) => {
      pairBox.textContent = '';
      pairBox.append(...nodes);
    };
    const pair = button('btn tonal', 'Pair a phone', async () => {
      fail(null);
      const result = await agent.pairPhone();
      if (!result || !result.ok) return fail(result);
      const img = el('img', 'remote-qr');
      img.alt = 'Pairing QR code';
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`;
      show(img, el('p', 'set-about', 'Scan this with your phone\'s camera. It works once, for 5 minutes.'));
    });
    const pairTg = button('btn ghost', 'Send the link to Telegram', async () => {
      fail(null);
      const result = await agent.sendPairToTelegram();
      if (!result || !result.ok) return fail(result);
      show(el('p', 'set-about', 'The link is in your Telegram chat. Open it on your phone within 5 minutes.'));
    });
    const pairing = row(phones, { name: 'Add a phone', about: 'Scan a code with the phone\'s camera.', end: [pairTg, pair] });
    pairing.root.append(pairBox);
    const devices = el('div', 'remote-devices');
    phones.append(devices);

    // ---------------------------------------------------------------- Telegram
    const telegram = card(more, 'Telegram');
    const tg = el('div');
    telegram.append(tg);
    let typing = false;

    function drawTelegram(info) {
      tg.textContent = '';
      if (info.telegram.ready) {
        const apk = button('btn tonal', 'Send the app to my phone', async () => {
          fail(null);
          apk.disabled = true;
          const result = await agent.sendApk();
          apk.disabled = false;
          if (!result || !result.ok) fail(result);
          else apk.textContent = 'Sent';
        });
        apk.disabled = !info.apk;
        const off = button('btn ghost', 'Disconnect', async () => {
          await agent.telegramDisconnect();
          render();
        });
        row(tg, { name: `Connected to @${info.telegram.bot}`, about: 'The address, pairing links and news about your tasks arrive there.', end: [off, apk] });
        return;
      }
      const connect = row(tg, { name: 'Get the links and news in Telegram', about: 'Make a bot with @BotFather, paste its token here, then send /start to your bot.' });
      const input = el('input');
      input.type = 'password';
      input.placeholder = '123456789:AA…';
      input.setAttribute('aria-label', 'Telegram bot token');
      input.addEventListener('focus', () => { typing = true; });
      const wait = el('p', 'set-about');
      const go = button('btn tonal', 'Connect', async () => {
        typing = true;
        fail(null);
        go.disabled = true;
        wait.textContent = 'Now open your bot in Telegram and send /start. Waiting up to 2 minutes.';
        const result = await agent.telegramConnect(input.value);
        typing = false;
        if (!result || !result.ok) fail(result);
        render();
      });
      const line = el('div', 'set-line');
      line.append(input, go);
      connect.root.append(line, wait);
    }

    let drawn = '';
    async function render() {
      const info = await agent.remoteInfo().catch(() => null);
      if (!info) return;
      more.hidden = !info.on;
      status.hidden = !info.on && !main.input.checked; // switched on, but it could not start: the reason stands here
      const count = info.connections;
      status.textContent = `${info.status}${count ? `, ${count} phone${count === 1 ? '' : 's'} connected` : ''}`;
      pair.disabled = !info.url;
      pairTg.hidden = !info.telegram.ready;
      pairTg.disabled = !info.url;
      // Drawn again only when something changed, so a click is never lost.
      const key = JSON.stringify([info.devices.map((d) => [d.id, d.name, when(d.lastSeen)]), info.telegram, info.apk]);
      if (key === drawn || typing) return;
      drawn = key;
      devices.textContent = '';
      for (const d of info.devices) {
        row(devices, { name: d.name, about: `Last seen ${when(d.lastSeen)}`, end: [button('btn ghost', 'Remove', async () => {
          const result = await agent.removeDevice(d.id);
          if (!result || !result.ok) fail(result);
          render();
        })] });
      }
      drawTelegram(info);
    }

    await render();
    const timer = setInterval(() => {
      if (document.body.contains(page)) render();
      else clearInterval(timer);
    }, 2000);
  };
}
