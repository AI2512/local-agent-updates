// stop-bar.js — the bar on top of the screen while Qwen uses the computer:
// "Qwen is using the computer — Stop (Ctrl+Alt+Q)". The bar's Stop button and
// the global shortcut both call onStop. The bar never takes the focus, so it
// does not get in the way of the windows Qwen works in.

import { BrowserWindow, globalShortcut, screen } from 'electron';

const SHORTCUT = 'Control+Alt+Q';
const STOP_URL = 'localagent-stop://now';

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:600 13px "Segoe UI",sans-serif}
.bar{box-sizing:border-box;height:100%;display:flex;align-items:center;gap:12px;padding:0 8px 0 16px;border-radius:999px;background:#221d1b;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.dot{width:8px;height:8px;border-radius:50%;background:#ff8a65}
.text{flex:1;white-space:nowrap}
a{color:#221d1b;background:#fff;border-radius:999px;padding:6px 14px;text-decoration:none}
</style></head><body><div class="bar"><span class="dot"></span><span class="text">Qwen is using the computer</span><a href="${STOP_URL}">Stop (Ctrl+Alt+Q)</a></div></body></html>`;

export function createStopBar({ onStop }) {
  let bar = null;

  function stop() {
    try {
      onStop();
    } catch {
      // The stop itself reports nothing here.
    }
  }

  function show() {
    if (bar && !bar.isDestroyed()) return;
    const area = screen.getPrimaryDisplay().workArea;
    const width = 420;
    bar = new BrowserWindow({
      width,
      height: 44,
      x: Math.round(area.x + (area.width - width) / 2),
      y: area.y + 8,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, javascript: false },
    });
    bar.setAlwaysOnTop(true, 'screen-saver');
    bar.webContents.on('will-navigate', (event, url) => {
      event.preventDefault();
      if (url.startsWith('localagent-stop:')) stop();
    });
    bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    bar.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
    bar.once('ready-to-show', () => bar && !bar.isDestroyed() && bar.showInactive());
    bar.on('closed', () => {
      bar = null;
    });
    try {
      globalShortcut.register(SHORTCUT, stop);
    } catch {
      // Another program holds the shortcut; the bar's button still works.
    }
  }

  function hide() {
    try {
      globalShortcut.unregister(SHORTCUT);
    } catch {
      // Nothing to undo.
    }
    if (bar && !bar.isDestroyed()) bar.destroy();
    bar = null;
  }

  return { show, hide, isShown: () => Boolean(bar && !bar.isDestroyed()) };
}
