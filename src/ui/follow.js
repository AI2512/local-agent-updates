// follow.js — keeps the end of the conversation in sight while it grows.
//
// Following means: new text moves the view down, smoothly. Scrolling up stops
// it, coming back to the end starts it again. The view only ever moves down by
// itself, so any move up is the person's.

import { calm } from './motion.js';

const NEAR = 48; // this close to the end counts as being there
const FAR = 1600; // further than this is a jump, not a glide
const SETTLE_MS = 70; // how fast the glide catches up

export function createFollow({ scroll, onChange }) {
  let on = true;
  let frame = null;
  let lastTop = 0;
  let lastTime = 0;
  const gap = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;

  function set(value) {
    if (on === value) return;
    on = value;
    onChange(on);
  }

  function jump() {
    scroll.scrollTop = scroll.scrollHeight;
  }

  function step(time) {
    frame = null;
    const left = gap();
    if (!on || left <= 0.5) return;
    const passed = Math.min(50, Math.max(1, time - lastTime));
    lastTime = time;
    // The further behind, the faster it catches up, so fast text never runs away.
    const speed = (1 + left / NEAR) / SETTLE_MS;
    scroll.scrollTop += Math.max(0.5, left * (1 - Math.exp(-passed * speed)));
    frame = requestAnimationFrame(step);
  }

  // Goes to the end: in a glide when it is near and the window is visible.
  function toEnd({ smooth = true } = {}) {
    if (!smooth || calm() || document.hidden || gap() > FAR) {
      jump();
      return;
    }
    if (frame === null && gap() > 0.5) {
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    }
  }

  scroll.addEventListener('scroll', () => {
    const top = scroll.scrollTop;
    if (gap() < NEAR) set(true);
    else if (top < lastTop - 1) set(false);
    lastTop = top;
  });

  return { isOn: () => on, start: () => set(true), stop: () => set(false), toEnd };
}
