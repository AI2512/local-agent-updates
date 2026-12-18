// target-view.js — the panel about the website Qwen looks into (target.js), above the
// status line: its name, what he has found out, and his last steps.
//
// It is there for a task about a site's security or facts, and in the hacker theme for every
// site he opens. It is open while he works and one line when he is done; a click opens or
// folds it. It is drawn only when something changed, and in the hacker theme a new fact is
// decoded letter by letter, once.

import { icon } from './assets/icons.js';
import { calm } from './motion.js';

const LAST = 3;
const NOISE = '01<>/#%&*+=?[]{}$';
const ROUNDS = 10;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// How a value looks in one round: settled from the left, noise after that.
function noisy(text, round) {
  const settled = Math.ceil((round / ROUNDS) * text.length);
  return text.slice(0, settled) + [...text.slice(settled)].map((c) => (c === ' ' ? ' ' : NOISE[Math.floor(Math.random() * NOISE.length)])).join('');
}

export function createTargetView({ root }) {
  let parts = null;
  let choice = null; // { open, running }: what the person chose, until he starts or ends
  let key = null;
  let store = null;
  let rows = new Map(); // the facts on the page: name -> { name, value, text }

  function build() {
    const head = el('button', 'target-head');
    head.type = 'button';
    const chevron = el('span', 'target-chevron');
    chevron.append(icon('down', 16));
    const host = el('span', 'target-host');
    const count = el('span', 'target-count');
    head.append(chevron, el('span', 'target-title', 'Target'), host, count);
    head.setAttribute('aria-controls', 'target-body');
    const body = el('div', 'target-body');
    body.id = 'target-body';
    const facts = el('dl', 'target-facts');
    const steps = el('ol', 'target-steps');
    const note = el('p', 'target-note');
    body.append(el('div', 'target-sweep'), facts, steps, note);
    root.textContent = '';
    root.append(head, body);
    parts = { head, host, count, body, facts, steps, note };
    head.addEventListener('click', () => {
      choice = { open: body.hidden, running: root.classList.contains('working') };
      fold(choice.open);
    });
  }

  function fold(open) {
    parts.body.hidden = !open;
    parts.head.setAttribute('aria-expanded', String(open));
    parts.head.title = open ? 'Fold this' : 'Show what he found out';
  }

  // A fact keeps its place on the page, so one that is being decoded goes on when another comes.
  function decode(row) {
    let round = 0;
    clearInterval(row.timer);
    row.timer = setInterval(() => {
      round += 1;
      const ends = round >= ROUNDS || !row.value.isConnected;
      if (ends) clearInterval(row.timer);
      row.value.textContent = ends ? row.text : noisy(row.text, round);
    }, 40);
  }

  function renderFacts(facts, arriving) {
    for (const [name, row] of rows) {
      if (facts.some((f) => f.name === name)) continue;
      row.name.remove();
      row.value.remove();
      rows.delete(name);
    }
    for (const fact of facts) {
      let row = rows.get(fact.name);
      if (!row) {
        row = { name: el('dt', null, fact.name), value: el('dd'), text: null, timer: null };
        rows.set(fact.name, row);
      }
      parts.facts.append(row.name, row.value); // in the order of the facts
      row.value.className = fact.tone;
      if (row.text === fact.value) continue;
      row.text = fact.value;
      row.value.title = fact.value;
      clearInterval(row.timer);
      row.value.textContent = fact.value;
      if (arriving) decode(row);
    }
    parts.facts.hidden = facts.length === 0;
  }

  function renderSteps(steps, running) {
    const last = steps.slice(-LAST);
    parts.steps.textContent = '';
    last.forEach((step, i) => {
      const row = el('li', step.status === 'running' && running ? 'now' : '');
      row.title = step.text;
      row.append(el('span', 'target-step', step.text));
      if (step.status === 'failed') row.append(el('span', 'target-failed', 'failed'));
      if (i === last.length - 1 && running) row.classList.add('last');
      parts.steps.append(row);
    });
    parts.steps.hidden = last.length === 0;
  }

  function noteOf(target, running, webOff) {
    if (target.steps.length > 0) return target.more.length > 0 ? `Also looked at ${target.more.slice(0, 4).join(', ')}` : '';
    if (webOff) return 'Web access is off, so he can’t open the site himself. Turn it on in Settings.';
    return running ? 'Getting ready' : 'Nothing found out yet';
  }

  // around: { store, running, matrix, webOff }. store: which conversation it belongs to.
  function render(target, around) {
    const { running, matrix } = around;
    const on = target !== null && (target.security || (matrix && target.pages > 0));
    root.hidden = !on;
    if (!on) return;
    const next = JSON.stringify([around, target]);
    if (next === key) return;
    key = next;
    const opened = store !== around.store; // a task that is opened shows everything at once
    store = around.store;
    if (parts === null || opened) {
      for (const row of rows.values()) clearInterval(row.timer);
      rows = new Map();
      choice = null;
      build();
    }
    if (choice !== null && choice.running !== running) choice = null;
    root.classList.toggle('working', running);
    fold(choice === null ? running : choice.open);
    parts.host.textContent = target.host;
    parts.count.textContent = [target.pages > 0 ? many(target.pages, 'page') : '', target.steps.length > 0 ? many(target.steps.length, 'step') : ''].filter(Boolean).join(' · ');
    renderFacts(target.facts, matrix && running && !opened && !calm());
    renderSteps(target.steps, running);
    const note = noteOf(target, running, around.webOff);
    parts.note.textContent = note;
    parts.note.hidden = note === '';
  }

  return { render };
}
