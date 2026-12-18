// computer-setup.js — puts computer use together for main.js: the helper
// process, the tools, and the Stop bar with its Ctrl+Alt+Q shortcut. While a
// task uses the computer, Nekuro's window is minimized so it does not
// cover the screen; it comes back when the task ends.

import path from 'node:path';
import { createDesktop } from './desktop.js';
import { createComputerExtension } from './computer-tools.js';
import { createStopBar } from './stop-bar.js';

const win = path.win32;

export function createComputer({ appDir, dataDir, getController, getMainWindow }) {
  const desktop = createDesktop({ sourceFile: win.join(appDir, 'src', 'helper', 'desktop.cs'), binDir: win.join(dataDir, 'bin') });
  const bar = createStopBar({
    onStop: () => {
      const controller = getController();
      if (!controller) return;
      for (const id of controller.runningTaskIds()) controller.stop(id);
    },
  });
  let activeTask = null;
  let restore = false;

  const extension = createComputerExtension({
    desktop,
    appPid: process.pid,
    onActive: (taskId) => {
      if (activeTask === taskId && bar.isShown()) return;
      activeTask = taskId;
      bar.show();
      const window = getMainWindow();
      if (window && !window.isDestroyed() && !window.isMinimized()) {
        window.minimize();
        restore = true;
      }
    },
  });

  function onEvent(event) {
    if (!event || event.type !== 'task-end' || event.taskId !== activeTask) return;
    activeTask = null;
    bar.hide();
    const window = getMainWindow();
    if (restore && window && !window.isDestroyed()) window.restore();
    restore = false;
  }

  return { extension, onEvent, desktop, bar, stop: () => { bar.hide(); desktop.stop(); } };
}
