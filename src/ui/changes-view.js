// changes-view.js — the changes panel: the changes of the open task.
//
// createChangesView(container, handlers) renders the change records of the
// task into the right panel. A proposed change shows its diff and, when its
// approval is still waiting, Accept and Reject with an optional reason; a
// saved change shows its diff and Undo; a rejected or undone change stays as
// a quiet note. "Undo all changes of this task" asks once, and the question
// names the number of files. handlers: { onDecide(approvalId, decision), onUndo(id),
// onUndoAll(taskId), onClose() }. render(changes, { taskId, approvals })
// rebuilds the panel; approvals is the waiting list from getState, so a
// proposed card finds the approval its buttons answer.

import { icon } from './assets/icons.js';
import { renderDiff, diffCounts } from './diff-view.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

const KIND_LABEL = { create: 'New file', edit: 'Edited file', delete: 'Deleted file' };

function statusPill(status) {
  switch (status) {
    case 'proposed': return el('span', 'pill pill-butter', 'Waiting for you');
    case 'applied': return el('span', 'pill pill-mint', 'Saved');
    case 'rejected': return el('span', 'pill pill-sand', 'Rejected');
    case 'undone': return el('span', 'pill pill-sand', 'Undone');
    default: return el('span', 'pill pill-sand', typeof status === 'string' && status !== '' ? status : 'Change');
  }
}

// The waiting approval of this change, if there is one.
function approvalFor(change, approvals) {
  if (!Array.isArray(approvals)) return null;
  for (const entry of approvals) {
    const request = entry && entry.request;
    if (request && request.kind === 'change' && request.change && request.change.id === change.id) {
      return entry;
    }
  }
  return null;
}

function buildCard(change, options) {
  const counts = diffCounts(change.diff);
  const card = el('div', 'change-card');
  const head = el('div', 'change-head');
  const disc = el('span', `disc disc-${change.kind === 'delete' ? 'rose' : 'mint'}`);
  disc.append(icon(change.kind === 'delete' ? 'delete' : change.kind === 'create' ? 'file' : 'edit', 16));
  head.append(disc);
  head.append(el('span', 'change-title', change.path || 'A file'));
  head.append(el('span', 'change-kind', KIND_LABEL[change.kind] || 'Change'));
  head.append(el('span', 'approval-add', `+${counts.added}`));
  head.append(el('span', 'approval-remove', `−${counts.removed}`));
  head.append(statusPill(change.status));
  card.append(head);
  if (change.diff && Array.isArray(change.diff.hunks) && change.diff.hunks.length > 0) {
    card.append(renderDiff(change.diff, { foldKey: `change-${change.id}` }));
  }

  if (change.status === 'proposed') {
    const approval = approvalFor(change, options.approvals);
    if (approval) {
      const note = el('textarea', 'approval-note');
      note.placeholder = 'A reason for rejecting, so the agent knows (optional)';
      note.rows = 2;
      card.append(note);
      const actions = el('div', 'approval-actions');
      // The card in the conversation keeps the one ink button of the screen;
      // the panel repeats the decision in tonal and ghost.
      const accept = button('btn tonal', 'Accept');
      const reject = button('btn ghost', 'Reject');
      accept.addEventListener('click', () => options.onDecide && options.onDecide(approval.approvalId, { allowed: true }));
      reject.addEventListener('click', () => options.onDecide && options.onDecide(approval.approvalId, { allowed: false, note: note.value }));
      actions.append(accept, reject);
      card.append(actions);
    }
  } else if (change.status === 'applied') {
    const actions = el('div', 'approval-actions');
    const undo = button('btn tonal', 'Undo');
    undo.append(icon('undo', 16));
    undo.addEventListener('click', () => options.onUndo && options.onUndo(change.id));
    actions.append(undo);
    card.append(actions);
  } else {
    card.classList.add('change-card-muted');
  }
  return card;
}

export function createChangesView(container, handlers = {}) {
  let currentTaskId = null;

  function render(changes, options) {
    const opts = options || {};
    currentTaskId = typeof opts.taskId === 'string' ? opts.taskId : null;
    const list = Array.isArray(changes) ? changes : [];
    container.textContent = '';

    const head = el('div', 'panel-head');
    head.append(el('h2', 'panel-title', 'Changes'));
    // The name is the accessible name of the button; the icon is all that is
    // drawn, so the label is visually hidden instead of overflowing the 32px
    // button out of the window.
    const close = button('icon-btn');
    close.append(el('span', 'visually-hidden', 'Close the changes panel'), icon('close', 16));
    close.addEventListener('click', () => handlers.onClose && handlers.onClose());
    head.append(close);
    container.append(head);

    if (list.length === 0) {
      container.append(el('p', 'panel-empty', 'No changes yet. When the agent edits a file, it appears here before it is saved.'));
      return;
    }

    const body = el('div', 'panel-body');
    for (const change of list) {
      body.append(buildCard(change, { ...opts, onDecide: handlers.onDecide, onUndo: handlers.onUndo }));
    }
    container.append(body);

    const applied = list.filter((change) => change.status === 'applied');
    if (applied.length > 0 && currentTaskId !== null) {
      const foot = el('div', 'panel-foot');
      const fileCount = new Set(applied.map((change) => change.path)).size;
      // Undo all asks once, and the question names the number of files.
      const askUndoAll = () => {
        foot.textContent = '';
        foot.append(el('span', 'panel-confirm-text', `Undo all ${fileCount} ${fileCount === 1 ? 'file' : 'files'}?`));
        const yes = button('btn tonal', 'Undo all');
        yes.addEventListener('click', () => handlers.onUndoAll && handlers.onUndoAll(currentTaskId));
        const no = button('btn ghost', 'Cancel');
        no.addEventListener('click', showUndoAll);
        foot.append(yes, no);
      };
      const showUndoAll = () => {
        foot.textContent = '';
        const undoAll = button('btn tonal', 'Undo all changes of this task');
        undoAll.append(icon('undo', 16));
        undoAll.addEventListener('click', askUndoAll);
        foot.append(undoAll);
      };
      showUndoAll();
      container.append(foot);
    }
  }

  return { render };
}