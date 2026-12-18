// search-view.js — Ctrl+F: a bar above the conversation that finds words in this
// chat, with the next and the previous place, and "All chats" for a list of every
// task that has them.
//
// The places are painted with the CSS Highlight API, so the messages themselves
// are not changed.

import { icon } from './assets/icons.js';
import { findInItems } from './search-text.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const TYPING_MS = 180;

export function createSearch({ root, conversationEl, scroll, agent, getItems, include, nodeOf, openTask, getState }) {
  let words = '';
  let found = []; // the items with the words
  let at = -1;
  let all = false;
  let timer = null;

  const input = el('input', 'search-input');
  input.type = 'search';
  input.placeholder = 'Find in this chat';
  input.setAttribute('aria-label', 'Find in this chat');
  const count = el('span', 'search-count');
  const iconButton = (name, label, run) => {
    const node = el('button', 'icon-btn');
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(icon(name, 16));
    node.addEventListener('click', run);
    return node;
  };
  const up = iconButton('down', 'Earlier place', () => step(-1));
  up.classList.add('search-up');
  const down = iconButton('down', 'Later place', () => step(1));
  const everywhere = el('button', 'btn ghost', 'All chats');
  everywhere.type = 'button';
  everywhere.setAttribute('aria-pressed', 'false');
  everywhere.addEventListener('click', () => {
    all = !all;
    everywhere.setAttribute('aria-pressed', String(all));
    everywhere.classList.toggle('on', all);
    input.placeholder = all ? 'Find in all chats' : 'Find in this chat';
    run();
    input.focus();
  });
  const bar = el('div', 'search-bar');
  bar.append(icon('search', 16), input, count, up, down, everywhere, iconButton('close', 'Close the search', () => close()));
  const results = el('div', 'search-results');
  results.hidden = true;
  root.append(bar, results);

  const marks = () => (globalThis.CSS && CSS.highlights ? CSS.highlights : null);

  // Paints every place on the page, and the current message's places stronger.
  function paint() {
    const store = marks();
    if (store === null) return;
    store.delete('found');
    store.delete('found-here');
    if (words === '' || root.hidden || all) return;
    const needle = words.toLowerCase();
    const here = at >= 0 && found[at] ? nodeOf(found[at].id) : null;
    const normal = [];
    const strong = [];
    const walker = document.createTreeWalker(conversationEl, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent.toLowerCase();
      for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
        const range = new Range();
        range.setStart(node, i);
        range.setEnd(node, i + needle.length);
        (here && here.contains(node) ? strong : normal).push(range);
      }
    }
    store.set('found', new Highlight(...normal));
    store.set('found-here', new Highlight(...strong));
  }

  function go() {
    const hit = found[at];
    if (!hit) return;
    include(hit.index);
    const node = nodeOf(hit.id);
    if (node) {
      // A place inside a closed step: the step opens.
      const line = node.querySelector('.tool-line[aria-expanded="false"]');
      if (line && !node.innerText.toLowerCase().includes(words.toLowerCase())) line.click();
      const top = node.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      scroll.scrollTop += top - scroll.clientHeight / 3;
    }
    count.textContent = `${at + 1} of ${found.length}`;
    paint();
  }

  function step(by) {
    if (found.length === 0) return;
    at = (at + by + found.length) % found.length;
    go();
  }

  async function run() {
    words = input.value.trim();
    results.hidden = true;
    results.textContent = '';
    if (words === '') {
      found = [];
      at = -1;
      count.textContent = '';
      paint();
      return;
    }
    if (!all) {
      found = findInItems(getItems(), words);
      at = found.length - 1; // the newest first: that is mostly the one meant
      if (found.length === 0) count.textContent = 'Nothing found';
      paint();
      go();
      return;
    }
    const asked = words;
    const list = words.length < 2 ? [] : await agent.searchTasks(words);
    if (asked !== words || !all) return;
    paint();
    count.textContent = list.length === 0 ? 'Nothing found' : `${list.length} ${list.length === 1 ? 'chat' : 'chats'}`;
    const folders = new Map(getState().folders.map((f) => [f.id, f.name]));
    for (const hit of list) {
      const row = el('button', 'search-hit');
      row.type = 'button';
      const line = el('span', 'search-hit-line');
      line.append(el('span', 'search-hit-title', hit.title), el('span', 'search-hit-where', `${folders.get(hit.folderId) || ''}, ${hit.count} ${hit.count === 1 ? 'place' : 'places'}`));
      row.append(line);
      if (hit.snippet) row.append(el('span', 'search-hit-text', hit.snippet));
      row.addEventListener('click', async () => {
        await openTask(hit.taskId);
        if (all) everywhere.click();
      });
      results.append(row);
    }
    results.hidden = list.length === 0;
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(run, TYPING_MS);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation(); // in the window behind it, Esc stops the task
      close();
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      if (input.value.trim() !== words) run();
      else step(event.shiftKey ? 1 : -1);
    }
  });

  function open() {
    root.hidden = false;
    input.focus();
    input.select();
    if (input.value.trim() !== '') run();
  }

  function close() {
    root.hidden = true;
    results.hidden = true;
    clearTimeout(timer);
    paint();
    const box = document.getElementById('composer-input');
    if (box) box.focus();
  }

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'f') return;
    if (!document.getElementById('dialog-backdrop').hidden) return;
    event.preventDefault();
    open();
  });

  return { open, close, isOpen: () => !root.hidden, repaint: () => { if (!root.hidden && words !== '' && !all) paint(); } };
}
