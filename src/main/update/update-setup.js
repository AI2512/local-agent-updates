// update-setup.js — the updates put together for main.js.

import fs from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { changesSince } from './changelog.js';
import { UPDATE_ADDRESS, UPDATE_KEY } from './release.js';
import { openSeen } from './seen.js';
import { markGood, takeLost } from './store.js';
import { createUpdater } from './updater.js';

const win = path.win32;

// The window checks use an address and a key of their own; never the packaged app.
function source() {
  const address = app.isPackaged ? '' : app.commandLine.getSwitchValue('update-address');
  if (!address) return { address: UPDATE_ADDRESS, publicKey: UPDATE_KEY };
  return { address, publicKey: readFileSync(app.commandLine.getSwitchValue('update-key'), 'utf8') };
}

function hasTasks(dataDir) {
  try {
    return readdirSync(win.join(dataDir, 'tasks')).some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

export function createUpdates({ dataDir, baseDir, codeDir, controller, isBusy, quit }) {
  const root = win.join(dataDir, 'app');
  const { version } = JSON.parse(readFileSync(win.join(codeDir, 'package.json'), 'utf8'));
  const { address, publicKey } = source();
  const seen = openSeen({ root, version, usedBefore: hasTasks(dataDir) });
  const updater = createUpdater({
    root, version, address, publicKey, isBusy,
    electron: process.versions.electron,
    fetch: (...args) => globalThis.fetch(...args),
    emit: (event) => controller.announce(event),
    isOn: () => controller.getPreferences().updates,
    restart() {
      app.relaunch();
      quit();
    },
    lost: takeLost(root),
  });

  // The browser extension is loaded from the installed folder, so a new version of
  // it goes there. Where Windows does not allow that, the old one stays.
  async function freshExtension() {
    if (codeDir === baseDir) return;
    for (const name of await fs.readdir(win.join(codeDir, 'extension'))) {
      await fs.copyFile(win.join(codeDir, 'extension', name), win.join(baseDir, 'extension', name));
    }
  }

  let confirmed = false;
  return {
    actions: {
      ...updater.actions,
      // What is new since the version the person had before, and everything there is.
      changelog: async () => ({ ok: true, version, fresh: changesSince(seen.from(), version), all: changesSince('0.0.0', version) }),
      seenChangelog: async () => {
        seen.done();
        return { ok: true };
      },
    },
    onEvent: updater.onEvent,
    // The window has asked for its data: this version works.
    confirm() {
      if (confirmed) return;
      confirmed = true;
      try {
        markGood(root, version);
      } catch {
        // It stays "tried" and gets its second start.
      }
      freshExtension().catch(() => {});
    },
  };
}
