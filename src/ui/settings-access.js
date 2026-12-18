// settings-access.js — the first page of Settings: what Qwen may do. At the top
// stands, in plain words, what he may do right now.

import { createCharacter, doingOf } from './character.js';
import { button, card, choice, copyButton, el, row, switchRow } from './settings-parts.js';

const commandsFree = (prefs, lock) => prefs.commandsWithoutAsking === true && !(lock && lock.ok === false);

// What he may do right now, from the switches.
export function accessText(prefs, lock) {
  const files = prefs.fullAccess
    ? 'Qwen can read files on the whole PC, but change them only in the folders you added.'
    : 'Qwen can read and change files only in the folders you added.';
  const commands = commandsFree(prefs, lock) ? 'He runs commands without asking.' : 'He asks before a command that could change something.';
  const web = prefs.webAccess === true;
  const computer = prefs.computerUse === true;
  const tools = web && computer ? 'He can use the web and your mouse and keyboard.'
    : web ? 'He can use the web, but not your mouse and keyboard.'
      : computer ? 'He can use your mouse and keyboard, but not the web.'
        : 'He can\'t use the web or your mouse and keyboard.';
  return `${files} ${commands} ${tools}`;
}

// The extension in the person's own browser: whether it is connected, and how to get it there.
export function extensionSteps(info) {
  const browser = info.browser;
  return {
    state: info.connected ? `Connected to ${browser ? browser.name : 'your browser'}` : 'Not connected yet',
    open: browser ? `Open ${browser.page} in ${browser.name} and turn on Developer mode.` : 'Open the extensions page of your browser and turn on Developer mode.',
    page: browser ? browser.page : null,
  };
}

async function extensionBlock(agent) {
  const info = await agent.extensionInfo().catch(() => null);
  if (!info || typeof info.key !== 'string') return null;
  const words = extensionSteps(info);
  const box = el('div', 'set-ext');
  box.append(el('span', info.connected ? 'pill pill-mint' : 'pill pill-butter', words.state));
  const steps = el('ol', 'set-steps');
  const step = (text, ...more) => {
    const item = el('li', null, text);
    if (more.length > 0) {
      const line = el('div', 'set-line');
      line.append(...more);
      item.append(line);
    }
    steps.append(item);
  };
  step(words.open, ...(words.page ? [el('span', 'dialog-path', words.page), copyButton(words.page)] : []));
  step('Choose "Load unpacked" and pick this folder.', el('span', 'dialog-path', info.folder), copyButton(info.folder));
  const key = el('input');
  key.type = 'password';
  key.readOnly = true;
  key.value = info.key;
  key.setAttribute('aria-label', 'Key for the browser extension');
  step('Click the new Nekuro icon in the browser, paste this key and save.', key, copyButton(() => key.value), button('btn ghost', 'New key', async () => {
    const result = await agent.resetExtensionKey();
    if (result && result.ok) key.value = result.key;
  }));
  const note = el('p', 'set-about', 'It works in Chrome, Edge, Vivaldi, Brave, Opera and other browsers made from Chromium, not in Firefox.');
  if (!info.connected) {
    box.append(steps, note);
    return box;
  }
  const again = el('details', 'set-more');
  again.append(el('summary', null, 'Connect another browser'), steps, note);
  box.append(again);
  return box;
}

export function accessPage({ agent }) {
  return async ({ page, state, save }) => {
    const prefs = { ...state.preferences };
    const lock = state.folderLock;
    const now = el('div', 'set-now');
    const qwen = createCharacter(40);
    qwen.set({ doing: doingOf({ activity: null, wake: null, model: state.model }) });
    const sentence = el('p', 'set-now-text', accessText(prefs, lock));
    sentence.setAttribute('aria-live', 'polite');
    now.append(qwen.node, sentence);
    page.append(now);

    const change = (key) => async (on) => {
      const saved = await save({ [key]: on });
      if (saved) {
        prefs[key] = on;
        sentence.textContent = accessText(prefs, lock);
      }
      return saved;
    };

    const box = card(page);
    switchRow(box, {
      name: 'Read files on the whole PC', on: prefs.fullAccess === true, change: change('fullAccess'),
      about: 'He can look for and read files outside your folders. He still can\'t change them.',
      more: 'He never reads Windows itself, browser passwords and cookies, keys and logins, Windows credentials, Telegram, Claude and wallet data, this app\'s own data, or files such as .env, keys, certificates and password lists.',
    });
    const commands = switchRow(box, {
      name: 'Run commands without asking', on: prefs.commandsWithoutAsking === true, change: change('commandsWithoutAsking'),
      about: 'For long tasks and for the night. Windows lets a command change files only inside the task\'s folder.',
      more: 'Commands can still read files and use the internet. A task then has no 60-step limit: he works until it is done or you stop him, and goes on by himself if Qwen4 crashes. In folders you set to read only, commands stay off.',
    });
    if (lock && lock.ok === false && lock.reason) commands.root.append(el('p', 'dialog-error', `${lock.reason} Until it works, commands ask first.`));

    // The web, and in which browser. The choice shows only while it counts.
    const under = el('div', 'set-under');
    const web = switchRow(box, {
      name: 'Use the web', on: prefs.webAccess === true,
      change: async (on) => {
        const saved = await change('webAccess')(on);
        if (saved) under.hidden = !on;
        return saved;
      },
      about: 'He can search the web, read pages and download files into the task\'s folder.',
    });
    under.hidden = prefs.webAccess !== true;
    const info = el('div', 'set-browser');
    const mineName = state.browserName ? `My ${state.browserName}` : 'My browser';
    async function showBrowser(which) {
      info.textContent = '';
      info.append(el('p', 'set-about', which === 'mine'
        ? 'He works in a window he opens himself, with the accounts you are logged in to. He asks you before he uses each site.'
        : 'A separate window that you can watch. He is not logged in anywhere.'));
      const block = which === 'mine' ? await extensionBlock(agent) : null;
      if (block) info.append(block);
    }
    const pick = choice('settings-browser', [['own', 'His own browser'], ['mine', mineName]], prefs.browser === 'mine' ? 'mine' : 'own', async (value) => {
      if (await save({ browser: value })) await showBrowser(value);
    });
    pick.setAttribute('role', 'radiogroup');
    pick.setAttribute('aria-label', 'Which browser he uses');
    under.append(pick, info);
    web.root.append(under);
    await showBrowser(prefs.browser === 'mine' ? 'mine' : 'own');

    switchRow(box, {
      name: 'Use my mouse and keyboard', on: prefs.computerUse === true, change: change('computerUse'),
      about: 'He sees your screen and works in other programs. Ctrl+Alt+Q stops him at once.',
      more: 'While he does it, a bar at the top of the screen says so, with a Stop button. He asks before he uses a browser or a terminal window, and every time before he types into a password field. You can stop him from the phone too.',
    });
  };
}

// The second page: the model, and how he works.
export function modelPage({ agent, openSetup, onWake }) {
  return async ({ page, state, save, fail }) => {
    const prefs = state.preferences;
    const box = card(page, 'The model');
    if (typeof agent.setup === 'function') {
      const { needed, title, chosen } = await agent.setup('current');
      const about = title ? `${chosen.vision ? 'With' : 'Without'} picture input. It runs on this PC, so nothing you write leaves it.`
        : needed ? 'The app downloads it for you, about 35 GB.' : 'Connected with your own Start Qwen4 file. It runs on this PC.';
      const model = row(box, {
        name: title || (needed ? 'Qwen4 is not installed yet' : 'Qwen4'), about,
        end: [button('btn tonal', needed ? 'Set up Qwen' : 'Change', openSetup)],
      });
      if (title) model.root.append(el('div', 'dialog-path', chosen.folder));
      if (!needed) {
        const again = button('btn tonal', 'Restart', async () => {
          again.disabled = true;
          fail(null);
          const result = await agent.setup('restart');
          again.disabled = false;
          if (result.ok) onWake();
          else fail(result);
        });
        row(box, { name: 'Restart Qwen4', about: 'Helps when he no longer answers. It takes about half a minute.', end: [again] });
      }
    }
    const work = card(page, 'How he works');
    switchRow(work, {
      name: 'Check his work before he finishes', on: prefs.reviewWork !== false, change: (on) => save({ reviewWork: on }),
      about: 'After changes he goes through everything you asked for once more. Simple work he finishes without it.',
      more: 'Turn it off and he is done as soon as he says so. That is faster, but he finds fewer of his own mistakes. It counts at once, also for a task that is running.',
    });
    switchRow(work, {
      name: 'Faster rewriting', on: prefs.fasterRewriting !== false, change: (on) => save({ fasterRewriting: on }),
      about: 'Helps when he writes a whole file again with small changes. In other work he can be a little slower.',
      more: 'He guesses ahead from text he has already read. A right guess saves time, a wrong one costs about a second. It counts from the next start of Qwen4.',
    });
  };
}
