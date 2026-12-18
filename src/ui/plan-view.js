// plan-view.js — Qwen's plan above the message box: one line that says how far
// he is, and the steps below it. A click on the line folds the steps away, so a
// long plan never takes the room of the conversation; the choice is remembered.
// Folded, the line names the step he is on. Open, the list is at most a few rows
// high and scrolls, and the active step is kept in view.
//
// The rows stay on the page and only what changed is drawn, so a step that is
// done can show its check once and the active step can move on smoothly.

import { icon } from './assets/icons.js';

const KEY = 'plan-folded';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The line's words, without DOM.
export function planSummary(steps) {
  const done = steps.filter((s) => s && s.status === 'done').length;
  const active = steps.find((s) => s && s.status === 'active');
  return { count: `${done} of ${steps.length} done`, now: active && typeof active.text === 'string' ? active.text : '' };
}

export function createPlanView({ root, memory = null }) {
  let folded = memory !== null && memory.getItem(KEY) === '1';
  let parts = null; // { head, now, count, list }
  let rows = []; // { row, mark, text, status }
  let activeRow = null;

  function build() {
    const head = el('button', 'plan-head');
    head.type = 'button';
    const chevron = el('span', 'plan-chevron');
    chevron.append(icon('down', 16));
    const now = el('span', 'plan-now');
    const count = el('span', 'plan-count');
    head.append(chevron, el('span', 'plan-title', 'Plan'), now, count);
    const list = el('div', 'plan-list');
    list.id = 'plan-steps';
    head.setAttribute('aria-controls', 'plan-steps');
    head.addEventListener('click', () => {
      folded = !folded;
      if (memory !== null) memory.setItem(KEY, folded ? '1' : '0');
      fold();
    });
    root.textContent = '';
    root.append(head, list);
    parts = { head, now, count, list };
    fold();
  }

  function fold() {
    parts.head.setAttribute('aria-expanded', String(!folded));
    parts.head.title = folded ? 'Show the steps' : 'Hide the steps';
    parts.now.hidden = !folded;
    parts.list.hidden = folded;
    if (!folded) showActive();
  }

  // The step he is on, in the middle of the list when there are more than fit.
  function showActive() {
    const { list } = parts;
    if (activeRow === null || !(list.scrollHeight > list.clientHeight)) return;
    list.scrollTop = activeRow.offsetTop - list.offsetTop - (list.clientHeight - activeRow.offsetHeight) / 2;
  }

  function render(snapshot) {
    if (!snapshot.running || !Array.isArray(snapshot.plan) || snapshot.plan.length === 0) {
      root.hidden = true;
      root.textContent = '';
      parts = null;
      rows = [];
      activeRow = null;
      return;
    }
    root.hidden = false;
    if (parts === null) build();
    const { count, now } = planSummary(snapshot.plan);
    if (parts.count.textContent !== count) parts.count.textContent = count;
    if (parts.now.textContent !== now) parts.now.textContent = now;

    while (rows.length > snapshot.plan.length) rows.pop().row.remove();
    let active = null;
    snapshot.plan.forEach((step, i) => {
      let entry = rows[i];
      if (!entry) {
        entry = { row: el('div'), mark: el('span', 'plan-mark'), text: el('span'), status: null };
        entry.row.append(entry.mark, entry.text);
        parts.list.append(entry.row);
        rows.push(entry);
      }
      const text = step && typeof step.text === 'string' ? step.text : '';
      const status = text !== '' ? step.status : '';
      if (status === 'active' && active === null) active = entry.row;
      if (entry.text.textContent !== text) entry.text.textContent = text;
      if (entry.status === status) return;
      entry.row.className = `plan-step${status === 'active' ? ' active' : status === 'done' ? ' done' : ''}`;
      // Only a step finished in front of the person gets the moving check.
      if (status === 'done' && entry.status !== null) entry.row.classList.add('just-done');
      entry.status = status;
      entry.mark.textContent = '';
      if (status === 'done') entry.mark.append(icon('check', 16));
      else if (status === 'active') entry.mark.append(el('span', null, '●'));
    });
    // Only when he moves on: a list the person scrolled stays where it is.
    if (active !== activeRow) {
      activeRow = active;
      if (!folded) showActive();
    }
  }

  return { render };
}
