// home-text.js — the words and sums of the home screen, without DOM.

// US dollars for a million tokens: read, read again from the cache, written. These are
// list prices, looked up on 17 December 2026:
//   Qwen4 35B A3B  Alibaba Cloud Model Studio, Singapore (the cache price: mixroute.ai)
//   Claude         Anthropic's own API
// They change now and then; this is the only place to correct.
export const PRICES = [
  { id: 'qwen', name: 'Qwen4 35B', read: 0.06, cached: 0.003, written: 0.36 },
  { id: 'sonnet', name: 'Claude Sonnet 5.5', read: 2, cached: 0.1, written: 10 },
  { id: 'opus', name: 'Claude Opus 5.5', read: 4, cached: 0.2, written: 20 },
];

export function costOf(price, { read, cached, written }) {
  return ((read - cached) * price.read + cached * price.cached + written * price.written) / 1e6;
}

export function moneyText(dollars) {
  if (dollars <= 0) return '$0';
  if (dollars < 0.01) return 'under $0.01';
  return dollars < 1000 ? `$${dollars.toFixed(2)}` : `$${Math.round(dollars).toLocaleString('en-US')}`;
}

export function tokenText(n) {
  if (n < 1000) return String(n);
  const [value, unit] = n < 999500 ? [n / 1000, 'K'] : n < 999.5e6 ? [n / 1e6, 'M'] : [n / 1e9, 'B'];
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)}${unit}`;
}

export function greeting(hour) {
  if (hour < 5) return 'Still up?';
  if (hour < 12) return 'Good morning';
  return hour < 18 ? 'Good afternoon' : 'Good evening';
}

const noon = (day) => new Date(`${day}T12:00:00`);
export const dayText = (day) => noon(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const longDayText = (day) => noon(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

// When a task was last worked on.
export function whenText(iso, now = Date.now()) {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 48 * 60) return 'yesterday';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function streakText({ streak, since }) {
  return streak > 1 ? `${streak} days in a row` : `since ${dayText(since)}`;
}

// The start of a message, to finish or send.
export const STARTERS = [
  { label: 'Explain this project', text: 'Look through this project and explain in plain words what it does, how it is built and where to start reading.' },
  { label: 'Find a bug', text: 'Find the bug behind this and fix it: ' },
  { label: 'Write tests', text: 'Write tests for the most important parts of this project and run them.' },
  { label: 'Build something new', text: 'Build this: ' },
];

// In the hacker theme there is one more. It only looks: what may be done to a site is for
// the person to decide and to write.
export const LOOK_INTO = {
  label: 'Look into a site',
  text: 'Gather info about a site I own or may test, and change nothing on it: what it runs on, its pages and forms, and which security headers are missing. End with a short report. The site: ',
};

// What the top of the home screen says.
export function heroText(folder, folders) {
  if (folder && folder.missing) return { line: `${folder.name} can't be found on the disk.`, add: false, starters: false };
  if (folder) return { line: 'What should we do in ', name: folder.name, add: false, starters: true };
  if (folders.length > 0) return { line: 'Choose a folder on the left to begin.', add: false, starters: false };
  return { line: "Choose a folder to work in. The agent's file tools can't open anything outside it.", add: true, starters: false };
}

// The folder that is open when the app starts: the one worked in last.
export function firstFolder({ folders, tasks }) {
  const there = folders.filter((f) => f.missing !== true);
  const last = tasks.find((t) => there.some((f) => f.id === t.folderId));
  return last ? last.folderId : there.length > 0 ? there[0].id : null;
}
