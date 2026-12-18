// frame.js — the window's frame: no title bar and no menu row, only Windows' own
// three buttons, drawn over the app's top bar in the app's colors. The top bar is what
// the window is moved by (frame.css).
//
// The menu is never seen, but its keys work: copy and paste, zoom, minimize, close.

import { Menu, nativeTheme } from 'electron';

export const BAR_HEIGHT = 47; // the top bar without its line

const buttons = (hacker = false) => ({ color: '#00000000', symbolColor: hacker ? '#6bbd89' : nativeTheme.shouldUseDarkColors ? '#b0a5a1' : '#766c69', height: BAR_HEIGHT });
export const background = () => (nativeTheme.shouldUseDarkColors ? '#151211' : '#fbf8f6');

export const frameOptions = () => ({ titleBarStyle: 'hidden', titleBarOverlay: buttons() });

export function setUpFrame(window) {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ]));
  // The page carries a theme color only while the hacker theme is on (ui/theme.js).
  let theme = null;
  const recolor = () => {
    if (window.isDestroyed()) return;
    window.setTitleBarOverlay(buttons(theme !== null));
    window.setBackgroundColor(theme === null ? background() : theme);
  };
  window.webContents.on('did-change-theme-color', (_event, color) => {
    theme = color || null;
    recolor();
  });
  nativeTheme.on('updated', recolor);
  window.on('closed', () => nativeTheme.off('updated', recolor));
}
