// night-view.js — night mode in the window: what to check before going to sleep,
// the night that is going on, and the summary in the morning.

import { icon } from './assets/icons.js';
import { clearWhenClosed } from './motion.js';
import { formatTime } from './activity.js';

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

const FIXES = { ask: 'Turn it on', line: 'Start the line', updates: 'Open Windows Update', computer: 'Turn it off' };

// The figures of a night, without DOM: [label, value].
export function nightFigures(n) {
  const list = [['Worked', formatTime(n.worked)], ['Steps', String(n.steps)], ['Tokens written', String(n.tokens).replace(/\B(?=(\d{3})+$)/g, '\u202f')]];
  if (n.maxTemp > 0) list.push(['Warmest', `${n.maxTemp} °C${n.hotMinutes > 0 ? `, ${n.hotMinutes} min at 87 or more` : ''}`]);
  if (n.changes > 0) list.push(['Files changed', String(n.changes)]);
  if (n.restarts > 0) list.push(['Qwen4 came back', `${n.restarts} ${n.restarts === 1 ? 'time' : 'times'}`]);
  if (n.loops > 0) list.push(['Replies cut off', `${n.loops}, he repeated himself`]);
  return list;
}

export function nightTitle(n) {
  return new Date(n.startedAt).getDate() === new Date(n.endedAt || n.until).getDate() ? `Night of ${day(n.startedAt)}` : `Night to ${day(n.endedAt || n.until)}`;
}

export function createNightView({ agent, backdrop, refresh }) {
  let dialog = null;
  let offered = null; // the summary that opened by itself

  function close() {
    if (dialog === null) return;
    document.removeEventListener('keydown', onKey, true);
    dialog = null;
    backdrop.hidden = true;
    clearWhenClosed(backdrop);
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function show(title) {
    const first = dialog === null;
    dialog = el('div', 'dialog night-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.append(el('h2', 'dialog-title', title));
    backdrop.textContent = '';
    backdrop.append(dialog);
    backdrop.hidden = false;
    if (first) document.addEventListener('keydown', onKey, true);
    return dialog;
  }

  function figures(n) {
    const list = el('dl', 'night-figures');
    for (const [label, value] of nightFigures(n)) list.append(el('dt', null, label), el('dd', null, value));
    return list;
  }

  function checksTable(n) {
    const table = el('table', 'night-checks');
    const head = el('tr');
    for (const text of ['Check', 'Steps', 'Warmest']) head.append(el('th', null, text));
    table.append(head);
    for (const c of n.checks) {
      const row = el('tr');
      for (const text of [clock(c.at), c.working || c.newSteps > 0 ? String(c.newSteps) : 'resting', c.maxTemp > 0 ? `${c.maxTemp} °C` : '']) row.append(el('td', null, text));
      table.append(row);
    }
    return table;
  }

  function problems(n) {
    return n.problems.map((p) => el('p', 'night-problem', `${clock(p.at)}: ${p.text.charAt(0).toUpperCase()}${p.text.slice(1)}`));
  }

  function actions(...nodes) {
    const row = el('div', 'dialog-actions');
    row.append(...nodes);
    dialog.append(row);
    nodes.at(-1).focus();
  }

  // ---------------------------------------------------------------- before

  async function showStart(error = null, form = null) {
    const prefs = (await agent.getState()).preferences || {};
    const chosen = form || { until: prefs.nightUntil || '08:00', hours: prefs.nightHours || 2, black: prefs.nightBlack !== false };
    const { checks } = await agent.night('checks', { until: chosen.until });
    const root = show('Night mode');
    root.append(el('p', 'dialog-text', 'Qwen works until the morning while the app watches over him.'));

    const fields = el('div', 'night-fields');
    const until = el('input', 'dialog-input');
    until.type = 'time';
    until.value = chosen.until;
    const hours = el('select', 'dialog-input');
    for (const n of [1, 2, 3, 4]) {
      const option = el('option', null, n === 1 ? 'every hour' : `every ${n} hours`);
      option.value = String(n);
      option.selected = n === chosen.hours;
      hours.append(option);
    }
    const read = () => ({ until: until.value, hours: Number(hours.value), black: black.checked });
    until.addEventListener('change', () => showStart(null, read()));
    for (const [text, input] of [['Until', until], ['Check', hours]]) {
      const label = el('label', 'night-field');
      label.append(el('span', 'dialog-label', text), input);
      fields.append(label);
    }
    const row = el('label', 'check-row');
    const black = el('input');
    black.type = 'checkbox';
    black.checked = chosen.black;
    row.append(black, document.createTextNode('Black screen. A click or a key brings it back.'));
    root.append(fields, row);

    const list = el('ul', 'night-list');
    for (const c of checks) {
      const item = el('li', c.ok ? 'ok' : 'bad');
      item.append(icon(c.ok ? 'check' : 'problem', 16), el('span', null, c.text));
      if (c.fix) {
        item.append(button('btn tonal', FIXES[c.fix], async () => {
          if (c.fix === 'ask') await agent.setPreferences({ commandsWithoutAsking: true });
          else if (c.fix === 'computer') await agent.setPreferences({ computerUse: false });
          else if (c.fix === 'line') await agent.startLine();
          else await agent.night('openUpdates');
          await refresh();
          if (c.fix !== 'updates') await showStart(null, read());
        }));
      }
      list.append(item);
    }
    root.append(list);
    if (error) root.append(el('p', 'dialog-error', error));
    const go = button('btn primary', 'Start the night', async () => {
      go.disabled = true;
      const form = read();
      const result = await agent.night('start', form);
      if (!result.ok) { await showStart(result.reason, form); return; }
      close();
      await refresh();
    });
    const work = checks.find((c) => c.id === 'work');
    go.disabled = !work.ok && work.fix === null;
    actions(button('btn ghost', 'Cancel', close), go);
  }

  // ---------------------------------------------------------------- during and after

  function showRunning(n) {
    const root = show('Night mode is on');
    root.append(el('p', 'dialog-text', `Until ${clock(n.until)}. The next check is at ${clock(Math.min(n.nextCheck, n.until))}.`), figures(n));
    if (n.checks.length > 0) root.append(checksTable(n));
    root.append(...problems(n));
    actions(button('btn ghost', 'Close', close), button('btn tonal', 'End the night', async () => {
      const result = await agent.night('stop');
      if (result.ok) showSummary(result.summary);
      await refresh();
    }));
  }

  function showSummary(n) {
    offered = n.startedAt;
    const root = show(nightTitle(n));
    const lead = n.reason === 'done' ? `All work was done at ${clock(n.endedAt)}.` : n.stillRunning ? 'Qwen still works on his task.' : `It ended at ${clock(n.endedAt)}.`;
    root.append(el('p', 'dialog-text', lead), figures(n));
    if (n.tasks.length > 0) {
      const list = el('ul', 'night-list');
      for (const t of n.tasks) {
        const item = el('li', t.reason === 'done' ? 'ok' : 'bad');
        item.append(icon(t.reason === 'done' ? 'check' : 'problem', 16), el('span', null, `${t.title}${t.reason === 'done' ? '' : t.reason === 'error' ? ' ended with an error' : t.reason === 'limit' ? ' used its 60 steps' : ' was stopped'}`));
        list.append(item);
      }
      root.append(list);
    }
    if (n.checks.length > 0) root.append(checksTable(n));
    root.append(...(n.problems.length > 0 ? problems(n) : [el('p', 'dialog-note', 'No problems.')]));
    actions(button('btn primary', 'Done', async () => {
      close();
      await agent.night('seen');
    }));
  }

  async function open() {
    const { night, summary } = await agent.night('current');
    if (night) showRunning(night);
    else if (summary) showSummary(summary);
    else await showStart();
  }

  return {
    open,
    // Night mode changed: the button follows, and the summary opens by itself.
    async onEvent(btn) {
      const { night, summary } = await agent.night('current');
      btn.classList.toggle('on', Boolean(night));
      btn.title = night ? `Night mode until ${clock(night.until)}` : 'Night mode';
      btn.setAttribute('aria-label', btn.title);
      if (summary && summary.startedAt !== offered && dialog === null) showSummary(summary);
    },
  };
}
