// theme.js — the hacker theme: whether it is on, and the words that switch it in the
// message box ("/matrix", "/matrix on", "/matrix off"). The colors are in tokens.css, the
// looks in matrix.css, the falling signs in rain.js.
//
// The choice is kept in this window's own storage. The theme-color mark in the page tells
// the window (main/frame.js) which color its three buttons need.

import { createRain, rainOver } from './rain.js';

const KEY = 'theme';
const root = () => document.documentElement;
let onChange = () => {};
let rain = null;

export const isMatrix = () => root().getAttribute('data-theme') === 'matrix';

// Once, when the window opens; listener runs each time the theme changes.
export function startTheme(listener) {
  onChange = listener;
  mark();
}

// -> true to switch it on, false to switch it off, null when the text is no such command.
export function matrixCommand(text, on = isMatrix()) {
  const match = /^\/matrix(?:\s+(on|off))?$/i.exec(String(text).trim());
  if (match === null) return null;
  return match[1] ? match[1].toLowerCase() === 'on' : !on;
}

// What the line under the message box says while a command is typed, or null.
export function commandHint(text, on = isMatrix()) {
  const typed = String(text).trim().toLowerCase();
  return typed !== '' && (typed.startsWith('/matrix') || '/matrix'.startsWith(typed)) ? `/matrix turns the hacker theme ${on ? 'off' : 'on'}` : null;
}

function mark() {
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!isMatrix()) {
    if (meta !== null) meta.remove();
    return;
  }
  if (meta === null) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  meta.content = getComputedStyle(root()).getPropertyValue('--canvas').trim();
}

export function setMatrix(on) {
  if (on === isMatrix()) return;
  if (on) root().setAttribute('data-theme', 'matrix');
  else root().removeAttribute('data-theme');
  try {
    localStorage.setItem(KEY, on ? 'matrix' : '');
  } catch {
    // It holds until the window closes.
  }
  mark();
  if (on) rainOver('Wake up, Nekuro…');
  onChange(on);
}

// The signs fall behind the home screen, and only there: a conversation stays quiet to read.
export function showRain(shown) {
  if (rain === null) {
    if (!shown || !isMatrix()) return;
    const canvas = document.createElement('canvas');
    canvas.id = 'rain';
    canvas.setAttribute('aria-hidden', 'true');
    document.getElementById('center').prepend(canvas);
    rain = createRain(canvas);
  }
  rain.run(shown && isMatrix());
}
