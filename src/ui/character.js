// character.js — Qwen himself: a small black pixel creature who shows what is
// going on. createCharacter(size) returns { node, set }; set({ doing, hot, night })
// changes what he does, and pixels.js has his frames. He is decoration: the words
// next to him say the same.
//
//   sleep  Qwen4 is not running     think  looks up, three dots appear
//   wake   he is starting           read   a book, and he turns the pages
//   idle   sits, blinks, looks at the pointer    write  types on a laptop
//   start  jumps up, and his shades drop on      run    swings a hammer (a command runs)
//   done   jumps with both arms up, confetti     ask    holds up a sign (waits for an OK)
//   oops   dizzy (it ended with an error)    web    looks through a magnifying glass
//   computer  reaches for the mouse pointer
//
// With hacker he wears a hood (the hacker theme, or a task that looks into a website's
// security) and does three things his own way:
//   hack  types, and ones and zeros rise     scan  holds up a radar     owned  shades on
//
// While he is idle he does something of his own now and then: he yawns, washes a paw,
// chases his tail or plays with a ball of yarn. A click on him, and there are hearts.

import { calm } from './motion.js';
import { draw, outline } from './pixels.js';

const NS = 'http://www.w3.org/2000/svg';
const FRAME_MS = 125;
const START_MS = 1400; // he finishes his jump before he goes on
const STILL = { sleep: 8, wake: 10, start: 9, think: 16, read: 4, write: 1, run: 1, web: 4, computer: 13, ask: 1, done: 23, oops: 0, idle: 0, hack: 5, scan: 4, owned: 30 }; // with reduced motion
const LAYERS = ['rim', 'body', 'hood', 'string', 'screen', 'eye', 'sky', 'page', 'soft', 'metal', 'wood', 'butter', 'peach', 'mint', 'lilac'];
// What he holds is in front of him, his hands and the sign's mark in front of that.
const FRONT = new Set(['write', 'run', 'ask', 'hack', 'scan']);

// What he does of his own, and for how many frames.
const TRICKS = { yawn: 16, lick: 36, chase: 32, yarn: 64, love: 18 };
const BY_HIMSELF = ['yawn', 'lick', 'chase', 'yarn'];
const WITH_HOOD = { tricks: { hack: 56, scan: 48, yawn: 16 }, doing: { write: 'hack', run: 'hack', web: 'scan', done: 'owned' } };
const PAUSE = [64, 200]; // frames between two of them: 8 to 25 seconds

const BODY_PARTS = 12; // ears, trunk, feet and tail come first in pixels.js

const path = (rects) => rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');

// What he does, from what the window knows. activity is the snapshot of activity.js.
export function doingOf({ activity, wake, model }) {
  if (activity && activity.running) {
    if (activity.phase === 'approval') return 'ask';
    if (activity.phase === 'starting') return 'start';
    if (activity.phase === 'thinking') return 'think';
    if (activity.phase === 'reading') return 'read';
    if (activity.phase === 'tool') return activity.tool === 'run_command' ? 'run' : /^(browser|web)_/.test(activity.tool || '') ? 'web'
      : /^(computer|screen|mouse)_/.test(activity.tool || '') ? 'computer' : /^(edit|write|delete)_file$/.test(activity.tool || '') ? 'write' : 'read';
    return 'write';
  }
  if (wake && wake.phase === 'waking') return 'wake';
  if (wake && wake.phase === 'failed') return 'oops';
  if (model === 'offline') return 'sleep';
  if (model === 'loading') return 'wake';
  if (activity && activity.ended === 'done') return 'done';
  if (activity && activity.ended === 'error') return 'oops';
  return 'idle';
}

export function createCharacter(size) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 20 20', width: size, height: size, 'aria-hidden': 'true', 'shape-rendering': 'crispEdges' })) svg.setAttribute(name, String(value));
  const layers = new Map([...LAYERS, 'hands'].map((name) => {
    const node = document.createElementNS(NS, 'path');
    node.setAttribute('class', `px-${name === 'hands' ? 'body' : name}`);
    svg.append(node);
    return [name, node];
  }));
  let now = { doing: 'idle', hot: false, night: false, hacker: false };
  let next = null;
  let t = 0;
  let since = 0; // when this began: by the clock, a covered window draws fewer frames
  let look = [0, 0];
  let trick = null; // { name, t }
  let lastTrick = '';
  const pause = () => PAUSE[0] + Math.floor(Math.random() * (PAUSE[1] - PAUSE[0]));
  let wait = pause();

  // One frame further with what he does of his own, or a frame closer to it.
  function play() {
    if (now.doing !== 'idle') return;
    if (trick !== null) {
      trick.t += 1;
      if (trick.t >= (now.hacker && WITH_HOOD.tricks[trick.name] || TRICKS[trick.name] || 0)) {
        trick = null;
        t = 0;
        wait = pause();
      }
    } else if ((wait -= 1) <= 0) {
      const choice = (now.hacker ? Object.keys(WITH_HOOD.tricks) : BY_HIMSELF).filter((name) => name !== lastTrick);
      lastTrick = choice[Math.floor(Math.random() * choice.length)];
      trick = { name: lastTrick, t: 0 };
    }
  }

  function paint() {
    const still = calm();
    const colors = trick === null ? draw(now.doing, still ? STILL[now.doing] : t, { ...now, look }) : draw(trick.name, trick.t, now);
    const bodyPixels = colors.body || [];
    // Everything of the body drawn after what he holds is a hand.
    const hands = FRONT.has(trick === null ? now.doing : trick.name) ? bodyPixels.slice(BODY_PARTS) : [];
    for (const [name, node] of layers) {
      const rects = name === 'rim' ? outline(colors.hood ? [...bodyPixels, ...colors.hood] : bodyPixels) : name === 'hands' ? hands : colors[name] || [];
      const d = path(rects);
      if (node.getAttribute('d') !== d) node.setAttribute('d', d);
    }
  }

  function change(to) {
    now = to;
    trick = null;
    t = 0;
    since = Date.now();
    svg.setAttribute('class', ['qwen', `is-${to.doing}`, to.hot ? 'hot' : '', to.night ? 'night' : '', to.hacker ? 'hacker' : ''].filter(Boolean).join(' '));
    paint();
  }

  function set({ doing: wanted, hot = false, night = false, hacker = false }) {
    const doing = hacker && WITH_HOOD.doing[wanted] || wanted;
    const to = { doing, hot, night, hacker };
    if (doing === now.doing) {
      next = null;
      if (hot !== now.hot || night !== now.night || hacker !== now.hacker) {
        const at = t;
        change(to);
        t = at;
      }
      return;
    }
    if (now.doing === 'start' && Date.now() - since < START_MS && !calm() && svg.isConnected) next = to;
    else {
      next = null;
      change(to);
    }
  }
  change(now);

  if (!calm()) {
    setInterval(() => {
      if (!svg.isConnected || document.hidden) return;
      t += 1;
      play();
      if (next !== null && Date.now() - since >= START_MS) {
        const to = next;
        next = null;
        change(to);
      } else paint();
    }, FRAME_MS);
    // His eyes follow the pointer while he has nothing to do.
    document.addEventListener('pointermove', (event) => {
      if (now.doing !== 'idle' || !svg.isConnected) return;
      const box = svg.getBoundingClientRect();
      const dx = event.clientX - (box.left + box.width / 2);
      const dy = event.clientY - (box.top + box.height / 2);
      look = [Math.abs(dx) < box.width / 2 ? 0 : Math.sign(dx), Math.abs(dy) < box.height / 2 ? 0 : Math.sign(dy)];
    }, { passive: true });
  }
  svg.addEventListener('click', () => {
    if (now.doing !== 'idle' || calm()) return;
    trick = { name: 'love', t: 0 };
    paint();
  });

  return { node: svg, set };
}
