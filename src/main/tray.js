// tray.js — the icon next to the clock: opens the window, shows what Qwen is
// doing, and carries the Windows notifications.
//
// The notifications are the tray's own balloons. They need no registration in
// Windows, so they work for the installed app and for a copied one alike.

import { Menu, Tray, nativeImage } from 'electron';
import { createNotifier } from './notify.js';

export function createTray({ iconFile, onOpen, onNight, onBlack, onQuit }) {
  const icon = nativeImage.createFromPath(iconFile);
  let tray = new Tray(icon);
  let clicked = null;
  tray.setToolTip('Nekuro');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Nekuro', click: () => onOpen() },
    { label: 'Night mode…', click: () => onNight() },
    { label: 'Make the screen black (Qwen keeps working)', click: () => onBlack() },
    { type: 'separator' },
    { label: 'Quit', click: () => onQuit() },
  ]));
  tray.on('click', () => onOpen());
  tray.on('balloon-click', () => { if (clicked) clicked(); });

  return {
    say(text) { if (tray) tray.setToolTip(text.slice(0, 120)); },
    notify({ title, text, onClick = onOpen }) {
      if (!tray) return;
      clicked = onClick;
      tray.displayBalloon({ iconType: 'custom', icon, title, content: text, respectQuietTime: true });
    },
    destroy() {
      if (tray) tray.destroy();
      tray = null;
    },
  };
}

// The icon with everything main.js has for it. At night the notifications rest:
// night mode tells what matters by Telegram and in the morning.
export function createTrayWithNotes({ iconFile, controller, nightMode, remote, showWindow, getWindow, onQuit }) {
  const tray = createTray({
    iconFile, onQuit,
    onOpen: () => showWindow(),
    onBlack: () => remote.night.on(),
    onNight: () => showWindow({ type: 'open-night' }),
  });
  const notify = createNotifier({
    show: tray.notify,
    inFront: () => { const w = getWindow(); return Boolean(w) && !w.isDestroyed() && w.isFocused(); },
    enabled: () => controller.getPreferences().notifications && !nightMode.isOn(),
    getTitle: async (id) => ((await controller.getState()).tasks.find((task) => task.id === id) || { title: 'A task' }).title,
    openTask: (taskId) => showWindow({ type: 'open-task', taskId }),
  });
  return {
    destroy: tray.destroy,
    onEvent(event) {
      if (event && event.type === 'task-start') tray.say('Nekuro: Qwen works');
      else if (event && event.type === 'task-end') tray.say('Nekuro');
      notify(event).catch(() => {});
    },
  };
}
