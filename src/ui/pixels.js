// pixels.js — Qwen's pixel frames: a small black creature with two ears and a tail
// on a grid of 20 by 20. draw(doing, t, extra) returns the colored pixels of frame
// t as { color: [[x, y, w, h], …] }, without DOM. Eight frames a second.
//
// Colors: body, eye, and for what he holds the tones of the app (tokens.css).

const THINK = 8;

export function draw(doing, t, { hot = false, night = false, hacker = false, look = [0, 0] } = {}) {
  const out = {};
  let at = null; // where his body is, for the hood
  let face = false; // seen from behind there is none
  const px = (color, x, y, w = 1, h = 1) => { (out[color] = out[color] || []).push([x, y, w, h]); };

  // ---------------------------------------------------------------- the parts

  // dy moves him up and down, dx sideways; low is how far he is pressed down. The tail
  // is on his right side, or with left on the other one.
  function body({ dx = 0, dy = 0, low = 0, tail = 0, feet = true, left = false } = {}) {
    const top = 8 + dy + low;
    at = { dx, dy, low, top };
    for (const [x, h] of [[4, 3], [5, 2], [6, 1]]) {
      px('body', x + dx, top - h, 1, h);
      px('body', 19 - x + dx, top - h, 1, h);
    }
    px('body', 4 + dx - (low > 2 ? 1 : 0), top, 12 + (low > 2 ? 2 : 0), 9 - low);
    if (feet) {
      px('body', 6 + dx, 17 + dy, 2, 2);
      px('body', 12 + dx, 17 + dy, 2, 2);
    }
    const ty = 15 + dy;
    const side = (x) => (left ? 19 - x : x) + dx;
    px('body', side(16), ty);
    px('body', side(17), ty - 1);
    px('body', side([18, 18, 17][tail]), ty - 3, 1, 2);
    if (tail === 1) px('body', side(19), ty - 4);
  }
  function eyes({ dx = 0, dy = 0, shut = false, glad = false, dizzy = false, x = 0, y = 0 } = {}) {
    face = true;
    for (const ex of [7 + dx, 12 + dx]) {
      if (shut) px('eye', ex - (ex < 10 + dx ? 1 : 0), 11 + dy, 2, 1);
      else if (glad) { px('eye', ex - 1, 11 + dy); px('eye', ex, 10 + dy); px('eye', ex + 1, 11 + dy); }
      else if (dizzy) { px('eye', ex - 1, 9 + dy); px('eye', ex + 1, 9 + dy); px('eye', ex, 10 + dy); px('eye', ex - 1, 11 + dy); px('eye', ex + 1, 11 + dy); }
      else px('eye', ex + x, 10 + dy + y, 1, 2);
    }
  }
  // up: 0 hanging, 1 to the side, 2 above the head
  function arms(left, right, { dx = 0, dy = 0 } = {}) {
    const one = (up, x, side) => {
      if (up === 2) px('body', x + side + dx, 7 + dy, 1, 5);
      else if (up === 1) px('body', side < 0 ? x - 1 + dx : x + dx, 12 + dy, 2, 1);
      else px('body', x + dx, 12 + dy, 1, 3);
    };
    one(left, 3, -1);
    one(right, 16, 1);
  }
  const blink = t % 34 === 33;
  const sway = [0, 0, 0, 1, 1, 1, 0, 0, 0, 2, 2, 2][t % 12];

  // ---------------------------------------------------------------- what he does

  let head = 0; // how far the cap and the sweat move with him
  if (doing === 'sleep') {
    const breath = t % 16 < 8 ? 0 : 1;
    head = 5 - breath;
    body({ low: 5 - breath, feet: false });
    eyes({ dy: 4, shut: true });
    const z = t % 24;
    const letter = (x, y) => { px('soft', x, y, 4, 1); px('soft', x + 2, y + 1); px('soft', x + 1, y + 2); px('soft', x, y + 3, 4, 1); };
    if (z > 5) letter(12, 5);
    if (z > 13) letter(16, 0);
  } else if (doing === 'wake') {
    const f = t % 20;
    if (f < 5) { head = 4; body({ low: 4, feet: false }); eyes({ dy: 3, shut: true }); }
    else if (f < 8) { head = 2; body({ low: 2, feet: false }); eyes({ dy: 2, shut: f < 7 }); }
    else if (f < 15) { head = -1; body({ dy: -1 }); arms(2, 2, { dy: -1 }); eyes({ dy: -1, shut: true }); px('peach', 9, 12, 2, 1); }
    else { body({ tail: 1 }); eyes({ shut: f === 17 }); }
  } else if (doing === 'start') {
    // Up he jumps, and the shades drop onto his nose.
    const dy = [1, -2, -5, -6, -5, -2, 1, 0, 0, 0][Math.min(t, 9)];
    head = dy;
    body({ dy: Math.min(0, dy), low: Math.max(0, dy), tail: t % 2 });
    arms(t > 0 && t < 6 ? 2 : 0, t > 0 && t < 6 ? 2 : 0, { dy: Math.min(0, dy) });
    if (t > 0 && t < 4) { px('soft', 4, 18, 2, 1); px('soft', 14, 18, 2, 1); }
    eyes({ dy: Math.min(0, dy) });
    const gy = Math.min(10, t * 2 - 3) + Math.min(0, dy);
    if (t > 1) { px('sky', 5, gy, 10, 1); px('sky', 6, gy + 1, 3, 1); px('sky', 11, gy + 1, 3, 1); px('eye', 6, gy); px('eye', 11, gy); }
  } else if (doing === 'think') {
    body({ tail: sway });
    eyes({ y: -1, x: t % 40 < 20 ? 1 : 0, shut: blink });
    arms(0, 1);
    const n = Math.floor((t % 20) / 4);
    for (let i = 0; i < 3; i++) if (n > i) px('peach', 6 + i * 3, n === i + 1 && t % 4 < 2 ? 0 : 1, 2, 2);
  } else if (doing === 'read') {
    const f = t % 24;
    body({ tail: sway });
    eyes({ x: f % 8 < 3 ? -1 : f % 8 < 6 ? 0 : 1 });
    px('sky', 3, 14, 14, 5);
    px('page', 4, 14, 5, 4);
    px('page', 11, 14, 5, 4);
    px('soft', 5, 15, 3, 1); px('soft', 5, 17, 2, 1);
    if (f > 20) px('page', f === 21 ? 12 : f === 22 ? 9 : 7, 13, 2, 5);
    else { px('soft', 12, 15, 3, 1); px('soft', 12, 17, 2, 1); }
  } else if (doing === 'write') {
    const f = t % 4;
    body({ tail: sway });
    eyes({ shut: blink, x: t % 24 < 12 ? 0 : 1 });
    px('metal', 5, 13, 10, 5);
    px('metal', 4, 18, 12, 1);
    px('peach', 9, 15, 2, 1);
    px('body', 3, f < 2 ? 16 : 17, 2, 2);
    px('body', 15, f < 2 ? 17 : 16, 2, 2);
  } else if (doing === 'run') {
    const f = t % 8;
    const hit = f > 4;
    head = hit ? 1 : 0;
    body({ low: hit ? 1 : 0, tail: hit ? 1 : 0 });
    eyes({ dy: hit ? 1 : 0, x: 1, shut: f === 5 });
    if (!hit) { px('wood', 17, 6, 1, 6); px('metal', 15, 3, 5, 3); px('body', 16, 11, 2, 1); }
    else { px('wood', 14, 13, 4, 1); px('metal', 17, 12, 3, 5); px('body', 14, 13, 2, 1); if (f < 7) { px('butter', 16, 17); px('butter', 19, 18); px('butter', 15, 19); } }
  } else if (doing === 'ask') {
    const up = t % 8 < 4 ? 0 : 1;
    body({ tail: sway });
    eyes({ shut: blink });
    px('wood', 17, 8 - up, 1, 6);
    px('body', 16, 12 - up, 2, 1);
    px('butter', 14, 1 - up + 1, 6, 6);
    px('body', 16, 3 - up, 2, 2);
    px('body', 16, 6 - up, 2, 1);
  } else if (doing === 'done') {
    const cheer = t < 20;
    const dy = cheer ? [0, -2, -4, -5, -4, -2, 0, 0, 0, 0][t % 10] : 0;
    head = dy;
    body({ dy, tail: cheer ? t % 2 : sway });
    eyes({ dy, glad: true });
    px('peach', 5, 13 + dy, 1, 1);
    px('peach', 14, 13 + dy, 1, 1);
    if (cheer) {
      arms(2, 2, { dy });
      [['mint', 1], ['butter', 4], ['lilac', 8], ['peach', 12], ['sky', 16], ['mint', 18]].forEach(([tone, x], i) => {
        const y = t - i - 1;
        if (y >= 0 && y < 17) px(tone, x + (Math.floor(y / 3) % 2), y, 1, 1 + (i % 2));
      });
    }
  } else if (doing === 'oops') {
    const dx = [0, 1, 0, -1][Math.floor(t / 4) % 4];
    body({ dx, tail: 2 });
    arms(2, 2, { dx, dy: 1 });
    eyes({ dx, dizzy: true });
    const star = Math.floor(t / 3) % 3;
    px('butter', 4 + star * 5, 2, 1, 1); px('butter', 3 + star * 5, 3, 3, 1); px('butter', 4 + star * 5, 4, 1, 1);
  } else if (doing === 'web') {
    // A magnifying glass goes from one eye to the other, and that eye is huge in it.
    const right = t % 32 >= 16;
    const lx = right ? 10 : 5;
    body({ tail: sway });
    px('eye', right ? 7 : 12, 10, 1, 2);
    if (!blink) px('eye', lx + 1 + (t % 16 < 8 ? 0 : 1), 9, 2, 3);
    px('sky', lx + 1, 8, 3, 1); px('sky', lx + 1, 12, 3, 1);
    px('sky', lx, 9, 1, 3); px('sky', lx + 4, 9, 1, 3);
    px('wood', lx + 4, 13); px('wood', lx + 5, 14); px('wood', lx + 6, 15);
  } else if (doing === 'computer') {
    // The mouse pointer flies over him; he reaches for it, and it clicks.
    const f = t % 32;
    const cx = f < 12 ? 2 + f : f < 16 ? 13 : f < 28 ? 13 - (f - 16) : 2;
    const click = (f >= 12 && f < 16) || f >= 28;
    const right = cx > 8;
    body({ tail: sway });
    eyes({ x: right ? 1 : -1, y: -1 });
    arms(right ? 0 : 2, right ? 2 : 0);
    px('page', cx, 0, 1, 4); px('page', cx + 1, 1, 1, 3); px('page', cx + 2, 2, 1, 2); px('page', cx + 1, 4);
    if (click && f % 2 === 0) { px('butter', cx - 2, 0); px('butter', cx - 2, 3); px('butter', cx + 4, 0); px('butter', cx + 4, 4); }
  } else if (doing === 'hack') {
    // He types faster than anyone can read, and ones and zeros rise from the laptop.
    const f = t % 2;
    body({ tail: sway });
    eyes({ x: [0, 0, 1, 1, 0, -1, -1, 0][Math.floor(t / 3) % 8], y: t % 24 < 18 ? 1 : 0, shut: blink });
    [[1, 0], [3, 7], [17, 4], [19, 11], [0, 14], [18, 17]].forEach(([x, start], i) => {
      const y = 13 - ((t + start) % 18);
      if (y < 0) return;
      if (i % 2 === 0) px('mint', x, y, 1, 3);
      else { px('mint', x - 1, y); px('mint', x + 1 > 19 ? 19 : x + 1, y); px('mint', x - 1, y + 2); px('mint', x + 1 > 19 ? 19 : x + 1, y + 2); px('mint', x - 1, y + 1); px('mint', x + 1 > 19 ? 19 : x + 1, y + 1); px('mint', x, y); px('mint', x, y + 2); }
    });
    px('metal', 5, 14, 10, 4);
    px('metal', 4, 18, 12, 1);
    px('mint', 9, 15, 2, 2);
    px('body', 3, 16 + f, 2, 2);
    px('body', 15, 17 - f, 2, 2);
  } else if (doing === 'scan') {
    // He holds up a small radar: its hand goes round, and something lights up.
    const step = Math.floor(t / 2) % 8;
    const [hx, hy] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]][step];
    body({ tail: sway });
    eyes({ x: 1, y: -1, shut: blink });
    px('metal', 13, 0, 5, 1); px('metal', 13, 6, 5, 1); px('metal', 12, 1, 1, 5); px('metal', 18, 1, 1, 5);
    px('screen', 13, 1, 5, 5);
    for (const k of [0, 1, 2]) px('eye', 15 + hx * k, 3 + hy * k);
    if (step > 1 && step < 6) px('page', 17, 5);
    if (step > 5 || step < 2) px('page', 13, 2);
    px('metal', 15, 7, 1, 4);
    px('body', 15, 10, 2, 2);
  } else if (doing === 'owned') {
    // He is in: the shades come down, and he nods.
    const drop = Math.min(10, t - 1);
    const nod = t > 12 && t % 12 < 2 ? 1 : 0;
    body({ low: nod, tail: sway });
    face = true;
    if (drop < 9) eyes();
    if (t > 0) {
      const y = drop + nod;
      px('sky', 5, y, 10, 1); px('sky', 6, y + 1, 3, 1); px('sky', 11, y + 1, 3, 1);
      px('page', 6 + Math.floor(t / 3) % 3, y); px('page', 11 + Math.floor(t / 3) % 3, y);
    }
    if (t < 26) {
      [2, 5, 9, 12, 16, 18].forEach((x, i) => {
        const y = t - 2 - i * 2;
        if (y >= 0 && y < 18) { px('mint', x, y, 1, 2); if (y > 2) px('soft', x, y - 2); }
      });
    }
  } else if (doing === 'yawn') {
    const open = [0, 0, 1, 2, 3, 3, 3, 3, 3, 3, 2, 1, 0, 0, 0, 0][Math.min(t, 15)];
    head = open > 1 ? -1 : 0;
    body({ dy: head, tail: open > 1 ? 1 : 0 });
    eyes({ dy: head, shut: open > 0 || t === 13 });
    if (open > 0) px('peach', 9, 13 + head, 2, open);
  } else if (doing === 'lick') {
    // He washes a paw: it comes up, and the tongue goes over it.
    const up = t > 2 && t < 34;
    const f = t % 4;
    body({ tail: sway });
    eyes({ shut: up });
    if (up) {
      px('soft', 5, f < 2 ? 13 : 14, 3, 2);
      px('peach', 8, f < 2 ? 14 : 13, 2, 1);
    }
  } else if (doing === 'chase') {
    // Round and round after his own tail, and then everything turns.
    const turn = Math.floor(t / 2) % 4; // front, one side, back, the other side
    if (t >= 24) { body({ dx: t % 4 < 2 ? 0 : 1 }); eyes({ dx: t % 4 < 2 ? 0 : 1, dizzy: true }); }
    else {
      body({ tail: t % 2, left: turn > 1, dy: t % 4 === 1 ? -1 : 0 });
      if (turn === 0) eyes({ x: 1 });
      else if (turn === 1) eyes({ dx: 3 });
      else if (turn === 3) eyes({ dx: -3 });
    }
  } else if (doing === 'yarn') {
    // A ball of yarn rolls to and fro, and he hops after it.
    const f = t % 32;
    const bx = f < 16 ? f : 31 - f;
    const near = bx > 4 && bx < 12;
    head = near && f % 4 < 2 ? -1 : 0;
    body({ dy: head, tail: t % 4 < 2 ? 1 : 0 });
    eyes({ dy: head, x: bx < 6 ? -1 : bx > 9 ? 1 : 0, y: 1 });
    px('peach', bx + 1, 15, 2, 1); px('peach', bx, 16, 4, 2); px('peach', bx + 1, 18, 2, 1);
    px('lilac', bx + [0, 2, 3, 1][Math.floor(f / 2) % 4], 16 + (Math.floor(f / 2) % 2));
  } else if (doing === 'love') {
    body({ tail: t % 4 < 2 ? 1 : 0 });
    eyes({ glad: true });
    px('peach', 5, 13); px('peach', 14, 13);
    for (const [x, start] of [[2, 0], [13, 5], [7, 10]]) {
      const y = 6 - Math.floor((t - start) / 2);
      if (t < start || y < 0) continue;
      px('peach', x, y); px('peach', x + 2, y); px('peach', x, y + 1, 3, 1); px('peach', x + 1, y + 2);
    }
  } else {
    body({ tail: sway });
    eyes({ x: look[0], y: look[1], shut: blink });
  }

  // ---------------------------------------------------------------- with everything

  // A hood over his ears, with his face dark in it and the strings hanging down.
  if (hacker && at !== null) {
    const { dx, dy, low, top } = at;
    const wide = low > 2 ? 1 : 0;
    const foot = 17 + dy;
    for (const [x, h] of [[4, 3], [5, 2], [6, 1]]) {
      px('hood', x + dx, top - h, 1, h);
      px('hood', 19 - x + dx, top - h, 1, h);
    }
    px('hood', 5 + dx, top - 1, 10, 1);
    px('hood', 3 + dx - wide, top, 14 + wide * 2, face ? 1 : foot - top);
    if (face) {
      const chin = Math.min(foot, top + 6);
      px('hood', 3 + dx - wide, top + 1, 2, foot - top - 1);
      px('hood', 15 + dx + wide, top + 1, 2, foot - top - 1);
      px('hood', 5 + dx, top + 1); px('hood', 14 + dx, top + 1);
      if (chin < foot) {
        px('hood', 5 + dx, chin, 10, foot - chin);
        px('string', 8 + dx, chin, 1, Math.min(2, foot - chin));
        px('string', 11 + dx, chin, 1, foot - chin);
      }
    }
  }
  if (night && !hacker) {
    const y = 4 + head;
    px('lilac', 4, y + 2, 12, 2);
    px('lilac', 6, y + 1, 10, 1);
    px('lilac', 8, y, 9, 1);
    px('lilac', 11, y - 1, 5, 1);
    px('lilac', 16, y + 1, 2, 1);
    px('soft', 3, y + 4, 14, 1);
    px('soft', 17, y + 2, 2, 2);
  }
  if (hot) {
    const y = 8 + head + Math.floor((t % THINK) / 2);
    px('sky', 17, y, 1, 1);
    px('sky', 16, y + 1, 3, 2);
  }
  return out;
}

// The pixels around the body, for a thin outline on a dark page.
export function outline(rects) {
  const on = new Set();
  for (const [x, y, w, h] of rects) for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) on.add(`${i} ${j}`);
  const edge = new Set();
  for (const key of on) {
    const [x, y] = key.split(' ').map(Number);
    for (const [i, j] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (!on.has(`${i} ${j}`)) edge.add(`${i} ${j}`);
  }
  return [...edge].map((key) => [...key.split(' ').map(Number), 1, 1]);
}
