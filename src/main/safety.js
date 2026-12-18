// safety.js — a mistake in one place must not take the whole app down.
//
// The task itself runs in the main process. When only the window's page dies (the
// graphics driver, too little memory), the page is loaded again and shows the task
// where it is. After a few times in a row it stays closed instead of going round in
// circles. What went wrong is written to dataDir\errors.log, which stays small.

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

const win = path.win32;
const LOG_MAX = 256 * 1024;
const TRIES = 3;
const WITHIN_MS = 5 * 60 * 1000;

export function createSafety({ dataDir, now = () => Date.now() }) {
  const file = win.join(dataDir, 'errors.log');

  function note(what, err) {
    const text = err && err.stack ? err.stack : String(err);
    console.error(what, text);
    try {
      mkdirSync(dataDir, { recursive: true });
      try {
        if (statSync(file).size > LOG_MAX) renameSync(file, win.join(dataDir, 'errors.old.log'));
      } catch {
        // No log yet.
      }
      appendFileSync(file, `${new Date(now()).toISOString()} ${what}: ${text}\n`);
    } catch {
      // The log is a help, not a duty.
    }
  }

  function watchProcess(proc) {
    proc.on('uncaughtException', (err) => note('uncaught error', err));
    proc.on('unhandledRejection', (err) => note('unhandled rejection', err));
  }

  function watchWindow(window, { isClosing }) {
    let times = [];
    window.webContents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || isClosing() || window.isDestroyed()) return;
      note('the page stopped', `${details.reason} (${details.exitCode})`);
      times = [...times.filter((at) => now() - at < WITHIN_MS), now()];
      if (times.length > TRIES) return;
      setTimeout(() => { if (!window.isDestroyed()) window.webContents.reload(); }, 300);
    });
    window.webContents.on('unresponsive', () => note('the page does not answer', 'unresponsive'));
  }

  return { note, watchProcess, watchWindow };
}
