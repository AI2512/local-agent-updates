// live.js — what is going on right now: the status line of the open task, Qwen4
// waking up, and the graphics card. It keeps their clocks, so app.js only tells
// it the state and asks it to draw.

import { createActivityView } from './activity-view.js';
import { createWake } from './wake.js';

const CARD_MS = 10000;

export function createLive({ root, app, agent, isRunning, getActivity, renderSoon, refreshState, isTaskOpen = () => false }) {
  const view = createActivityView(root);
  const wake = createWake({ memory: globalThis.localStorage });
  let model = 'offline';
  let machine = null;
  let night = false;

  // The model's status on the page, for Qwen's mark (motion.css).
  function see(state) {
    model = state.model;
    night = document.getElementById('night-btn') !== null && document.getElementById('night-btn').classList.contains('on');
    wake.see(model, state.modelStart);
    app.setAttribute('data-model', wake.isWaking() ? 'loading' : model);
  }

  function render({ hacker = false } = {}) {
    view.render(getActivity().snapshot(), machine, wake.view(), { model: wake.isWaking() ? 'loading' : model, night, hacker, resting: isTaskOpen() });
  }

  // Asking the graphics card can wake it, so it is asked only while Qwen4 works.
  async function readMachine() {
    if (!isRunning() || document.hidden || model !== 'ready' || typeof agent.machineInfo !== 'function') return;
    machine = await agent.machineInfo().catch(() => null);
  }

  setInterval(() => {
    if (document.hidden) return;
    if (wake.isWaking()) refreshState(); // a start is followed closely
    else if (isRunning() || wake.view() !== null) renderSoon();
  }, 1000);
  setInterval(readMachine, CARD_MS);

  return { see, render, wakeUp: () => wake.press() };
}
