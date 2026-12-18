// activity-view.js — the status line above the message box: Qwen himself
// (character.js), what the task is doing, and the steps, time, speed and graphics card on the
// right. After a finished task it says how long it took. While Qwen4 starts,
// the same line shows him waking up.

import { formatTime } from './activity.js';
import { failedText } from './wake.js';
import { play } from './motion.js';
import { createCharacter, doingOf } from './character.js';

const HOT = 87; // the temperature NVIDIA aims to stay under on this card
const LONG_PHASE_MS = 10000;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// What the line says while Qwen4 starts, or null.
export function wakeText(wake) {
  if (!wake) return null;
  if (wake.phase === 'waking') return { label: 'Waking up Qwen4', more: formatTime(wake.ms), mark: 'waking', share: wake.share };
  if (wake.phase === 'ready') return { label: 'Qwen4 is ready', more: '', mark: 'finished', share: null };
  return { label: failedText(wake), more: '', mark: 'failed', share: null };
}

// What the line says, without DOM.
export function activityText(activity) {
  if (activity.finished) return { label: `Done in ${formatTime(activity.totalMs)}`, more: '' };
  if (!activity.running) return null;
  let more = '';
  if (activity.progress !== null) more = `${Math.round(activity.progress * 100)}%`;
  else if (activity.size !== null && activity.size >= 1000) more = `${(activity.size / 1000).toFixed(1)} KB`;
  else if (activity.phaseMs >= LONG_PHASE_MS) more = formatTime(activity.phaseMs);
  return { label: activity.label, more };
}

// What the line says while nothing runs.
export function restText(activity, model) {
  if (model === 'offline') return 'Asleep. Start Qwen4 to wake him up.';
  if (model === 'loading') return 'Waking up';
  if (activity.ended === 'stopped') return 'Stopped';
  return activity.ended === 'error' ? 'Something went wrong' : 'Ready';
}

export function activityFacts(activity, machine) {
  const facts = [];
  if (activity.steps > 0) facts.push({ text: `${activity.steps} ${activity.steps === 1 ? 'step' : 'steps'}`, title: 'Tools used in this run' });
  if (activity.finished) return facts;
  facts.push({ text: formatTime(activity.totalMs), title: 'Time since this run started' });
  if (activity.speed !== null) facts.push({ text: `${activity.speed} tokens/s`, title: 'How fast Qwen4 writes' });
  if (machine && machine.ok) {
    const gb = (mb) => (mb / 1024).toFixed(1);
    const hot = machine.slowed || machine.temperature >= HOT;
    facts.push({
      text: `${machine.temperature} °C`, hot,
      title: `Graphics card: ${gb(machine.memoryUsed)} of ${gb(machine.memoryTotal)} GB used${machine.slowed ? '. It is slowing down because of the heat.' : ''}`,
    });
  }
  return facts;
}

export function createActivityView(root) {
  const line = el('div', 'activity-line');
  const mark = el('span', 'activity-mark');
  const label = el('span', 'activity-label');
  label.setAttribute('role', 'status');
  const more = el('span', 'activity-more');
  const facts = el('span', 'activity-facts');
  line.append(mark, label, more, facts);
  const track = el('div', 'activity-track');
  const fill = el('div', 'activity-fill');
  track.append(fill);
  root.append(line, track);
  root.hidden = true;
  const qwen = createCharacter(40);
  mark.append(qwen.node);

  function setFacts(list) {
    while (facts.children.length > list.length) facts.children[facts.children.length - 1].remove();
    list.forEach((fact, i) => {
      let node = facts.children[i];
      if (!node) {
        node = el('span', 'activity-fact');
        facts.append(node);
      }
      if (node.textContent !== fact.text) node.textContent = fact.text;
      node.title = fact.title;
      node.classList.toggle('hot', fact.hot === true);
    });
  }

  // around: { model, night, hacker, resting }. hacker: he wears his hood. resting: a task is open and nothing runs, so
  // the line stays and he sits there; without it an idle line is hidden.
  function render(activity, machine, wake = null, { model = 'ready', night = false, hacker = false, resting = false } = {}) {
    const waking = activity.running ? null : wakeText(wake);
    const text = waking || activityText(activity) || (resting ? { label: restText(activity, model), more: '' } : null);
    root.hidden = text === null;
    if (text === null) return;
    const hot = activity.running && machine !== null && machine.ok && (machine.slowed || machine.temperature >= HOT);
    qwen.set({ doing: doingOf({ activity, wake: activity.running ? null : wake, model }), hot, night, hacker });
    if (label.textContent !== text.label) {
      label.textContent = text.label;
      play(label, 'swap-text');
    }
    if (more.textContent !== text.more) more.textContent = text.more;
    setFacts(waking || (!activity.running && !activity.finished) ? [] : activityFacts(activity, machine));
    root.classList.toggle('waking', Boolean(waking && waking.mark === 'waking'));
    label.classList.toggle('wrap', Boolean(waking && waking.mark === 'failed'));
    const share = waking ? waking.share : activity.running ? activity.progress : null;
    track.classList.toggle('on', share !== null);
    // A bar that starts again starts from the left, it does not run back.
    if (share !== null) fill.style.transform = `scaleX(${share.toFixed(3)})`;
    else if (!track.classList.contains('on')) fill.style.transform = 'scaleX(0)';
  }

  return { render };
}
