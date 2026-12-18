// update-view.js — a new version in the window: the button in the top bar, what is
// new before and after the update, and the card in Settings.

import { formatTime } from './activity.js';
import { changelogBody, changelogHead } from './changelog-view.js';
import { clearWhenClosed } from './motion.js';
import { button, card, el, row, switchRow } from './settings-parts.js';

// The words of every state, without DOM.
export function updateText(u, now = Date.now()) {
  if (!u.ready) return `Version ${u.version}. Updates are not set up in this version.`;
  if (u.phase === 'checking') return `Version ${u.version}. Looking for a new one.`;
  if (u.phase === 'loading' || u.phase === 'ready') return `Version ${u.update.version} is being installed.`;
  if (u.update) return `You have version ${u.version}. Version ${u.update.version} is ready.`;
  if (u.reason) return `Version ${u.version}. ${u.reason}`;
  if (u.checkedAt === null) return `Version ${u.version}.`;
  const ago = now - u.checkedAt;
  return `Version ${u.version} is the newest one, checked ${ago < 60000 ? 'just now' : `${formatTime(ago)} ago`}.`;
}

export function barLabel(u) {
  if (!u || !u.update) return null;
  if (u.phase === 'loading' || u.phase === 'ready') return 'Updating';
  return u.whenFree ? `Version ${u.update.version} comes when he is done` : `Update to ${u.update.version}`;
}

export function createUpdateView({ agent, backdrop, barButton }) {
  let u = null;
  let dialog = null;
  let closed = null; // what follows when the open dialog is closed, however it is closed

  function close() {
    if (dialog === null) return;
    document.removeEventListener('keydown', onKey, true);
    dialog = null;
    backdrop.hidden = true;
    clearWhenClosed(backdrop);
    const then = closed;
    closed = null;
    if (then !== null) then();
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function show(title, ...nodes) {
    const first = dialog === null;
    dialog = el('div', 'dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.append(el('h2', 'dialog-title', title), ...nodes);
    backdrop.textContent = '';
    backdrop.append(dialog);
    backdrop.hidden = false;
    if (first) document.addEventListener('keydown', onKey, true);
  }

  function actions(...nodes) {
    const row = el('div', 'dialog-actions');
    row.append(...nodes);
    dialog.append(row);
    nodes.at(-1).focus();
  }

  function open(error = null) {
    if (!u || !u.update) return;
    const list = el('ul', 'update-news');
    for (const line of u.update.news) list.append(el('li', null, line));
    const note = u.whenFree ? 'It installs by itself as soon as Qwen is done.'
      : u.update.needsSetup ? 'This version needs the new Setup, because the base of the app changed. Ask for it where you got the app. Your tasks and the model stay.'
        : 'Nekuro restarts, which takes a few seconds. Your tasks, settings and the model stay as they are.';
    show(`Version ${u.update.version}`, list, el('p', 'dialog-note', note));
    if (error) dialog.append(el('p', 'dialog-error', error));
    if (u.update.needsSetup) { actions(button('btn primary', 'Close', close)); return; }
    if (u.whenFree) {
      actions(button('btn ghost', 'Do not install it yet', async () => { await agent.update('cancelLater'); close(); }), button('btn primary', 'Close', close));
      return;
    }
    const go = button('btn primary', 'Update and restart', async () => {
      go.disabled = true;
      go.textContent = 'Updating';
      const result = await agent.update('install');
      if (result.ok) return;
      if (result.busy) askLater(result.reason);
      else open(result.reason);
    });
    actions(button('btn ghost', 'Later', close), go);
  }

  function askLater(reason) {
    show(`Version ${u.update.version}`, el('p', 'dialog-text', reason));
    actions(button('btn ghost', 'Not now', close), button('btn primary', 'Install it when he is done', async () => {
      await agent.update('install', { later: true });
      close();
    }));
  }

  function showLost() {
    show('The update did not work', el('p', 'dialog-text', `Version ${u.lost} did not start on this PC, so version ${u.version} is running again. Nothing of yours is lost, and this version is not offered again.`));
    actions(button('btn primary', 'Close', async () => { close(); await agent.update('seenLost'); }));
  }

  // What is new: once after an update, and from Settings with every version.
  function showChangelog(title, about, entries) {
    show(title, changelogBody(entries));
    dialog.classList.add('changelog-dialog');
    dialog.firstChild.replaceWith(changelogHead(title, about));
    actions(button('btn primary', 'Close', close));
  }

  async function showNews() {
    const log = await agent.update('changelog').catch(() => null);
    // Not over something else that is open; then it comes at the next start.
    if (!log || !log.ok || log.fresh.length === 0 || !backdrop.hidden) return;
    showChangelog(`Welcome to ${log.version}`, 'The update is done. Here is what has changed.', log.fresh);
    closed = () => agent.update('seenChangelog');
  }

  async function openChangelog() {
    const log = await agent.update('changelog');
    if (log.ok) showChangelog('What has changed', `You have version ${log.version}.`, log.all);
  }

  function draw() {
    const label = barLabel(u);
    barButton.hidden = label === null;
    if (label !== null && barButton.textContent !== label) barButton.textContent = label;
    if (u.lost && dialog === null && backdrop.hidden) showLost();
  }

  barButton.addEventListener('click', () => open());
  agent.update('current').then((now) => {
    if (!now.ok) return;
    u = now;
    draw();
    if (!u.lost) showNews();
  });

  return {
    onEvent(event) {
      u = event.update;
      draw();
    },
    // The card in Settings.
    rows: ({ openDialog, showAll }) => async ({ page, state, save }) => {
      const box = card(page, 'Updates');
      const now = row(box, { name: 'This version', about: ' ', end: [el('div', 'remote-actions')] });
      const at = now.root.querySelector('.remote-actions');
      const draws = (current) => {
        now.about.textContent = updateText(current);
        at.textContent = '';
        if (!current.ready) return;
        if (current.update) at.append(button('btn tonal', 'See what is new', openDialog));
        else at.append(button('btn tonal', 'Look now', async (event) => { event.target.disabled = true; draws(await agent.update('check')); }));
      };
      draws(await agent.update('current'));
      row(box, { name: 'What has changed', about: 'The news of every version so far.', end: [button('btn tonal', 'Read it', showAll)] });
      switchRow(box, {
        name: 'Look for new versions by itself', on: state.preferences.updates !== false, change: (on) => save({ updates: on }),
        about: 'Nothing is installed without your click.',
        more: 'It asks GitHub for the newest version and sends nothing about you.',
      });
    },
    open,
    openChangelog,
  };
}
