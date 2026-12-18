// rain.js — the signs that fall in the hacker theme. Twelve pictures a second on a small
// canvas, and none at all while the window is covered, not in front or the home screen is
// closed: the graphics card belongs to Qwen4. Nothing falls with reduced motion.

import { calm } from './motion.js';

const SIGNS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ0123456789';
const CELL = 18;
const FRAME_MS = 83;
const OVER_MS = 1900;

const anySign = () => SIGNS[Math.floor(Math.random() * SIGNS.length)];

export function createRain(canvas, { dense = false } = {}) {
  const pen = canvas.getContext('2d', { alpha: false });
  let drops = [];
  let timer = null;
  let colors = null;
  let wanted = false;

  function fit() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || (canvas.width === width && canvas.height === height)) return;
    canvas.width = width;
    canvas.height = height;
    pen.fillStyle = colors.back;
    pen.fillRect(0, 0, width, height);
    pen.font = `${CELL - 4}px "Cascadia Mono", "MS Gothic", monospace`;
    const rows = Math.ceil(height / CELL);
    drops = Array.from({ length: Math.ceil(width / CELL) }, () => ({ y: Math.floor((Math.random() * (dense ? 1.1 : 2) - (dense ? 0.3 : 1)) * rows), speed: dense || Math.random() < 0.5 ? 1 : 0.5, last: '' }));
  }

  function step() {
    if (document.hidden || !document.hasFocus()) return;
    fit();
    const rows = canvas.height / CELL;
    // The earlier signs fade a little with every picture.
    pen.globalAlpha = 0.1;
    pen.fillStyle = colors.back;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.globalAlpha = 1;
    drops.forEach((drop, i) => {
      const row = Math.floor(drop.y);
      drop.y += drop.speed;
      if (Math.floor(drop.y) === row) return;
      if (row >= 0) {
        // The sign before this one loses its light.
        if (drop.last !== '') {
          pen.fillStyle = colors.sign;
          pen.fillText(drop.last, i * CELL, row * CELL);
        }
        drop.last = anySign();
        pen.fillStyle = colors.head;
        pen.fillText(drop.last, i * CELL, (row + 1) * CELL);
      }
      if (row > rows && Math.random() > 0.9) {
        drop.y = -Math.floor(Math.random() * rows * 0.6);
        drop.last = '';
      }
    });
  }

  function run(on) {
    if (on === wanted) return;
    wanted = on;
    canvas.hidden = !on;
    clearInterval(timer);
    timer = null;
    if (!on || calm()) return;
    const style = getComputedStyle(document.documentElement);
    colors = { back: style.getPropertyValue('--canvas').trim(), sign: style.getPropertyValue('--mint-mid').trim(), head: style.getPropertyValue('--text').trim() };
    canvas.width = 0; // it starts empty, at the size it has now
    timer = setInterval(step, FRAME_MS);
  }

  return { run };
}

// The theme comes on: the signs fall over the whole window for a moment, with a line typed
// in the middle. It takes no clicks and no keys, so nobody has to wait for it.
export function rainOver(line) {
  const last = document.getElementById('rain-over');
  if (last !== null) last.remove();
  if (calm()) return;
  const over = document.createElement('div');
  over.id = 'rain-over';
  over.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const words = document.createElement('p');
  over.append(canvas, words);
  document.body.append(over);
  const rain = createRain(canvas, { dense: true });
  rain.run(true);
  let shown = 0;
  const typing = setInterval(() => {
    shown += 1;
    words.textContent = line.slice(0, shown);
    if (shown >= line.length) clearInterval(typing);
  }, 55);
  setTimeout(() => over.classList.add('leaving-rain'), OVER_MS);
  setTimeout(() => {
    clearInterval(typing);
    rain.run(false);
    over.remove();
  }, OVER_MS + 500);
}
