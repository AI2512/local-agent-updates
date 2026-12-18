// night-setup.js — night mode put together for main.js: what it looks at, how it
// keeps the PC awake, and the steps the window can ask for.

import { powerMonitor, powerSaveBlocker, shell } from 'electron';
import { createNight } from './night.js';
import { nightChecks, readUpdates } from './night-checks.js';
import { freeSpace } from './setup/pc.js';

export function createNightMode({ dataDir, getController, screen, telegram, execFile }) {
  let awake = null;
  const controller = () => getController();

  // The fuller of the two disks that matter: the app's and the running task's.
  async function roomLeft() {
    const state = await controller().getState();
    const task = state.tasks.find((t) => state.running.includes(t.id)) || state.tasks.find((t) => state.queue.includes(t.id));
    const folder = task && state.folders.find((f) => f.id === task.folderId);
    const sizes = [await freeSpace(dataDir), folder ? await freeSpace(folder.path) : null].filter((n) => n !== null);
    return sizes.length > 0 ? Math.min(...sizes) : null;
  }

  const night = createNight({
    dataDir, screen,
    getState: () => controller().getState(),
    machineInfo: () => controller().machineInfo(),
    freeSpace: roomLeft,
    tell: (text) => { if (telegram.ready()) telegram.say(text); },
    emit: (event) => controller().announce(event),
    // The display stays on for Windows: on a laptop like this one, a display that
    // turns off puts the PC into a light sleep that pauses Qwen.
    keepAwake(on) {
      if (awake !== null) powerSaveBlocker.stop(awake);
      awake = on ? powerSaveBlocker.start('prevent-display-sleep') : null;
    },
  });

  const actions = {
    current: () => night.current(),
    async checks({ until }) {
      const state = await controller().getState();
      const checks = nightChecks({
        state, until, now: Date.now(), updates: await readUpdates({ execFile }), free: await roomLeft(),
        onBattery: powerMonitor.isOnBatteryPower(), telegram: telegram.ready(),
      });
      return { ok: true, checks, preferences: state.preferences };
    },
    async start({ until, hours, black }) {
      const saved = await controller().setPreferences({ nightUntil: until, nightHours: hours, nightBlack: black });
      return saved.ok ? night.start({ until, hours, black }) : saved;
    },
    stop: () => night.stop(),
    seen: () => night.seen(),
    // Only this one page of Windows Settings: the person pauses the updates there.
    openUpdates() {
      shell.openExternal('ms-settings:windowsupdate');
      return { ok: true };
    },
  };

  return { actions, onEvent: night.onEvent, isOn: night.isOn };
}
