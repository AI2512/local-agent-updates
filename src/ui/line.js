// line.js — the words about tasks that wait in line, without DOM.

const PLACES = ['Next', '2nd', '3rd'];
export const placeText = (place) => PLACES[place - 1] || `${place}th`;

// The place of a task in line, from 1, or 0.
export const placeOf = (state, taskId) => (Array.isArray(state.queue) ? state.queue.indexOf(taskId) + 1 : 0);

// What the window says above the message box about the line, or null.
export function lineNotice(state, taskId) {
  const count = Array.isArray(state.queue) ? state.queue.length : 0;
  if (count === 0) return null;
  const place = placeOf(state, taskId);
  const held = state.queuePaused === true && state.running.length === 0;
  if (held) {
    const first = state.tasks.find((t) => t.id === state.queue[0]);
    const name = first ? `"${first.title}"` : 'A task';
    return { text: count === 1 ? `${name} waits in line.` : `${name} and ${count - 1} more wait in line.`, button: 'Start it', step: 'start' };
  }
  if (place === 0) return null;
  const before = place === 1 ? 'It starts by itself when Qwen4 is free.' : `${place - 1} ${place === 2 ? 'task goes' : 'tasks go'} first.`;
  return { text: `This task waits in line. ${before}`, button: 'Take it out', step: 'leave', ...(place > 1 ? { second: 'Make it next' } : {}) };
}
