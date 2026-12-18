// small-dialog.js — a small question in the shared dialog layer: a title, the
// content build(dialog) adds, and Cancel next to one action. Esc, Cancel and a
// click beside it close it. The action's reason is shown when it is refused.

import { clearWhenClosed } from './motion.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// action: { text, className, run }; run answers { ok, reason }.
export function openSmallDialog({ backdrop, title, build, action }) {
  const back = document.activeElement;
  backdrop.textContent = '';
  const dialog = el('div', 'dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', title);
  dialog.append(el('h2', 'dialog-title', title));
  const focusFirst = build(dialog);
  const error = el('p', 'dialog-error');
  error.hidden = true;
  const actions = el('div', 'dialog-actions');
  const cancel = el('button', 'btn ghost', 'Cancel');
  const go = el('button', `btn ${action.className}`, action.text);
  cancel.type = 'button';
  go.type = 'button';
  actions.append(cancel, go);
  dialog.append(error, actions);
  backdrop.append(dialog);
  backdrop.hidden = false;

  function close() {
    if (backdrop.hidden) return;
    document.removeEventListener('keydown', onKey, true);
    backdrop.removeEventListener('click', onBeside);
    backdrop.hidden = true;
    clearWhenClosed(backdrop);
    if (back && typeof back.focus === 'function') back.focus();
  }

  async function run() {
    go.disabled = true;
    const result = await action.run();
    go.disabled = false;
    if (result && result.ok) {
      close();
      return;
    }
    error.hidden = false;
    error.textContent = (result && result.reason) || 'That did not work. Try again.';
  }

  function onKey(event) {
    // The dialog takes Esc for itself: in the window behind it, Esc stops the task.
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && event.target && event.target.tagName === 'INPUT') {
      event.preventDefault();
      run();
    }
  }

  function onBeside(event) {
    if (event.target === backdrop) close();
  }

  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('click', onBeside);
  cancel.addEventListener('click', close);
  go.addEventListener('click', run);
  (focusFirst || cancel).focus();
  return close;
}
