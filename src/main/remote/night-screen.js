// night-screen.js: a black screen for the night that keeps Qwen working.
//
// On this kind of laptop (modern standby), turning the display off puts
// Windows into a light sleep that pauses Qwen and breaks the phone link.
// Remote control keeps the display "on" for Windows instead, and this covers
// every screen with a black window. On an OLED panel black pixels are off,
// so the screen draws almost nothing and nothing static can burn in.
// A click or a key brings the screen back.

import { BrowserWindow, screen } from 'electron';

// The page sets its title to "wake" on a click or key; the main process
// listens for that, so the page needs no preload or Node access.
const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>night</title>
<style>html,body{margin:0;height:100%;background:black;cursor:none;overflow:hidden}
p{position:absolute;bottom:24px;width:100%;text-align:center;font:14px system-ui,sans-serif;color:dimgray;opacity:0;transition:opacity .4s}
body.hint p{opacity:1}</style></head>
<body><p>Qwen is working. Click or press a key to turn the screen back on.</p>
<script>let t=null;addEventListener('mousemove',()=>{document.body.classList.add('hint');clearTimeout(t);t=setTimeout(()=>document.body.classList.remove('hint'),3000)});
const wake=()=>{document.title='wake'};addEventListener('mousedown',wake);addEventListener('keydown',wake);</script></body></html>`;

export function createNightScreen() {
  let windows = [];

  function on() {
    if (windows.length > 0) return;
    for (const display of screen.getAllDisplays()) {
      const { x, y, width, height } = display.bounds;
      const w = new BrowserWindow({
        x, y, width, height, frame: false, fullscreen: true, skipTaskbar: true, show: false, backgroundColor: 'black',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      w.setAlwaysOnTop(true, 'screen-saver');
      w.on('page-title-updated', (_e, title) => {
        if (title === 'wake') off();
      });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
      w.once('ready-to-show', () => w.show());
      w.on('closed', () => {
        windows = windows.filter((other) => other !== w);
      });
      windows.push(w);
    }
  }

  function off() {
    const open = windows;
    windows = [];
    for (const w of open) if (!w.isDestroyed()) w.close();
  }

  return { on, off, isOn: () => windows.length > 0 };
}
