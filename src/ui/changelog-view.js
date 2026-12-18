// changelog-view.js — what is new, as it stands in a dialog: one version after the
// other, each in its parts (New, Better, Fixed, Good to know).

import { createCharacter } from './character.js';
import { el } from './settings-parts.js';
import { isMatrix } from './theme.js';

const longDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// entries: [{ version, date, parts: [{ title, items }] }], newest first.
export function changelogBody(entries) {
  const body = el('div', 'changelog');
  body.tabIndex = 0; // it scrolls with the arrow keys too
  body.setAttribute('role', 'region');
  body.setAttribute('aria-label', 'What is new');
  for (const entry of entries) {
    const version = el('section', 'changelog-version');
    if (entries.length > 1) version.append(el('h3', 'changelog-name', `Version ${entry.version}, ${longDay(entry.date)}`));
    for (const part of entry.parts) {
      const list = el('ul', 'changelog-items');
      for (const item of part.items) list.append(el('li', null, item));
      version.append(el('h4', 'changelog-part', part.title), list);
    }
    body.append(version);
  }
  return body;
}

// The cat is glad about the update.
export function changelogHead(title, about) {
  const head = el('div', 'changelog-head');
  const qwen = createCharacter(60);
  qwen.set({ doing: 'done', hacker: isMatrix() });
  const words = el('div');
  words.append(el('h2', 'dialog-title', title), el('p', 'changelog-about', about));
  head.append(qwen.node, words);
  return head;
}
