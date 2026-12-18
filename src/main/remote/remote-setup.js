// remote-setup.js — remote control put together for main.js.
//
// The "Remote control" switch starts the server (127.0.0.1 only) and the
// cloudflared tunnel. While it is on: the PC and its display stay awake (on
// this laptop a display that turns off puts Windows into a light sleep that
// pauses Qwen), and the tray and the bot's /screenoff cover the screen with
// black instead (night-screen.js). Closing the window hides Local
// Agent to the tray (tray.js) instead of quitting, and the Telegram bot gets the new
// address each time the tunnel starts, a note when a task ends, and a note
// when an approval waits and no phone is connected.

import path from 'node:path';
import { app, powerSaveBlocker } from 'electron';
import { openRemoteStore } from './remote-store.js';
import { createPairingCodes, createLockout } from './remote-guard.js';
import { createRemoteServer, REMOTE_PORT } from './remote-server.js';
import { createTunnel } from './tunnel.js';
import { createTelegram } from './telegram.js';
import { remoteActions } from './remote-actions.js';
import { createNightScreen } from './night-screen.js';

const win = path.win32;
const HELP = 'Commands: /link the address of your PC now · /pair pair a phone (works once, 5 minutes) · /app get the Android app · /screenoff make the PC screen black (Qwen keeps working).';

export function createRemote({ appDir, dataDir, getController }) {
  const store = openRemoteStore({ dataDir });
  const codes = createPairingCodes();
  const lockout = createLockout();
  const telegram = createTelegram({ store });
  const state = { on: false, url: null, status: 'Off', connections: 0 };
  let blocker = null;
  let lastPrefs = {};
  const night = createNightScreen();
  const screenOff = () => night.on();
  const told = new Set();

  function announce() {
    const controller = getController();
    if (controller && typeof controller.announce === 'function') controller.announce({ type: 'remote', info: publicInfo() });
  }

  function publicInfo() {
    return { on: state.on, status: state.status, url: state.url, connections: state.connections };
  }

  // Local addresses are signed only for testing (the emulator reaches the PC as 10.0.2.2).
  const testing = process.env.LOCAL_AGENT_REMOTE_TEST === '1';
  const server = createRemoteServer({
    store,
    codes,
    lockout,
    getController,
    uiDirs: { app: win.join(appDir, 'src', 'remote-ui'), ui: win.join(appDir, 'src', 'ui') },
    allowedOrigins: () => [state.url, ...(testing ? [`http://127.0.0.1:${REMOTE_PORT}`, `http://10.0.2.2:${REMOTE_PORT}`] : [])].filter(Boolean),
    onConnections: (n) => {
      state.connections = n;
      announce();
    },
  });

  const tunnel = createTunnel({
    port: REMOTE_PORT,
    onUrl: (url) => {
      state.url = url;
      announce();
      if (url) telegram.say(`Your PC is online. Tap to open Nekuro:\n${url}/open?u=${encodeURIComponent(url)}\n\n${HELP}`);
    },
    onStatus: (status) => {
      state.status = status;
      announce();
    },
  });

  const actions = remoteActions({ store, codes, telegram, server, state, appDir, announce });

  // Commands sent to the bot from the person's own chat (telegram.js listen).
  async function onCommand(command) {
    if (command === '/link') {
      await telegram.say(state.url ? `Your PC: ${state.url}/open?u=${encodeURIComponent(state.url)}` : 'Remote control is starting; ask again in a moment.');
    } else if (command === '/pair') {
      const result = await actions.sendPairToTelegram();
      if (!result.ok) await telegram.say(result.reason);
    } else if (command === '/screenoff') {
      screenOff();
      await telegram.say(lastPrefs.computerUse
        ? 'The PC screen is black now. Computer use is on, though: turn it off in Settings for the night, or Qwen clicks on a black screen.'
        : 'The PC screen is black now and Qwen keeps working. A click or a key on the PC brings it back.');
    } else if (command === '/app') {
      const result = await actions.sendApk();
      if (!result.ok) await telegram.say(result.reason);
    } else {
      await telegram.say(`Nekuro is connected.${state.url ? `\nYour PC: ${state.url}/open?u=${encodeURIComponent(state.url)}` : ''}\n\n${HELP}`);
    }
    announce();
  }

  async function turnOn() {
    if (state.on) return;
    state.on = true;
    try {
      await server.start();
    } catch (err) {
      state.on = false;
      state.status = `The remote server could not start: ${err.message}`;
      announce();
      return;
    }
    tunnel.start();
    telegram.listen(onCommand);
    keepAwake();
    announce();
  }

  function turnOff() {
    if (!state.on) return;
    state.on = false;
    tunnel.stop();
    telegram.stopListening();
    server.stop();
    codes.cancel();
    releaseAwake();
    night.off();
    state.url = null;
    state.status = 'Off';
    announce();
  }

  // The PC and its display stay awake while remote control is on: on modern
  // standby a display that turns off puts Windows into a light sleep.
  function keepAwake() {
    if (blocker !== null && powerSaveBlocker.isStarted(blocker)) return;
    blocker = powerSaveBlocker.start('prevent-display-sleep');
  }

  function releaseAwake() {
    if (blocker !== null && powerSaveBlocker.isStarted(blocker)) powerSaveBlocker.stop(blocker);
    blocker = null;
  }

  function apply(prefs) {
    if (!prefs) return;
    lastPrefs = prefs;
    if (prefs.remoteControl) turnOn();
    else turnOff();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: prefs.startWithWindows === true, path: process.execPath });
  }

  async function taskTitle(taskId) {
    try {
      const st = await getController().getState();
      const task = st.tasks.find((t) => t.id === taskId);
      return task && task.title ? task.title : 'A task';
    } catch {
      return 'A task';
    }
  }

  function onEvent(event) {
    if (!event || typeof event.type !== 'string') return;
    if (event.type === 'preferences') apply(event.preferences);
    if (!state.on) return;
    // The PC window's status line: four times a second is too much for a phone link.
    if (event.type === 'activity' || event.type === 'setup' || event.type === 'night' || event.type === 'update' || event.type.startsWith('open-')) return;
    server.broadcast(event);
    if (event.type === 'auto-continue' && event.state === 'resumed') {
      taskTitle(event.taskId).then((title) => telegram.say(`Qwen4 had stopped and is back. Going on with: ${title}`));
    }
    if (event.type === 'task-end' && event.taskId) {
      taskTitle(event.taskId).then((title) => telegram.say(`Done: ${title}${event.reason && event.reason !== 'done' ? ` (${event.reason})` : ''}`));
    }
    if (event.type === 'approval' && event.approvalId && state.connections === 0 && !told.has(event.approvalId)) {
      told.add(event.approvalId);
      taskTitle(event.taskId).then((title) => telegram.say(`${title} is waiting for your OK.${state.url ? `\n${state.url}/open?u=${encodeURIComponent(state.url)}` : ''}`));
    }
  }

  return {
    apply,
    onEvent,
    keepsRunning: () => state.on,
    night,
    telegram,
    stop: turnOff,
    actions,
  };
}
