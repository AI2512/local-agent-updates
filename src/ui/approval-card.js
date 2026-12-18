// approval-card.js — the white card that waits for the person's answer: a change
// with its diff and Accept, Reject and Accept all; a command with Run once, Don't
// run and Allow all commands in this task; or a question from the web and computer
// tools. Accept all covers creating and editing files, never deleting them, so a
// deletion card offers only Accept and Reject. (Moved out of conversation-view.js.)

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

export function buildApproval(item, onDecide) {
  const request = item.request || {};
  const card = el('div', 'approval-card');
  const head = el('div', 'approval-head');

  if (request.kind === 'ask') {
    const disc = el('span', 'disc disc-sky');
    disc.append(icon('command', 16));
    head.append(disc);
    head.append(el('span', 'approval-title', typeof request.title === 'string' ? request.title : 'Qwen asks to go on'));
    head.append(el('span', 'pill pill-butter', 'Waiting for you'));
    card.append(head);
    if (typeof request.detail === 'string' && request.detail !== '') {
      card.append(el('p', 'approval-why', request.detail));
    }
    if (typeof request.image === 'string' && request.image.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.className = 'approval-image';
      img.src = request.image;
      img.alt = 'What Qwen sees';
      card.append(img);
    }
    const actions = el('div', 'approval-actions');
    const allow = button('btn primary', 'Allow');
    const deny = button('btn tonal', "Don't allow");
    allow.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: true }));
    deny.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: false }));
    actions.append(allow, deny);
    card.append(actions);
    return card;
  }

  if (request.kind === 'command') {
    const disc = el('span', 'disc disc-lilac');
    disc.append(icon('command', 16));
    head.append(disc);
    head.append(el('span', 'approval-title', typeof request.command === 'string' ? request.command : 'A command'));
    card.append(head);
    const code = el('div', 'code-block');
    const pre = el('pre', 'code-pre');
    pre.append(el('code', null, request.command || ''));
    code.append(pre);
    card.append(code);
    if (typeof request.folder === 'string' && request.folder !== '') {
      card.append(el('p', 'approval-folder', request.folder));
    }
    // With the folder lock (folder-lock.js), Windows keeps the command's writes inside the folder.
    card.append(el('p', 'approval-why', request.locked === true
      ? 'Runs with the folder lock: it cannot change anything outside this folder.'
      : 'This command can reach files outside your folder.'));
    if (request.seconds > 120) {
      card.append(el('p', 'approval-why', `It may run for up to ${Math.round(request.seconds / 60)} minutes.`));
    }
    if (typeof request.lockNote === 'string' && request.lockNote !== '') {
      card.append(el('p', 'approval-why', `This command will run without the folder lock: ${request.lockNote}`));
    }
    if (typeof request.why === 'string' && request.why !== '' && request.why !== 'This command can reach files outside your folder.') {
      card.append(el('p', 'approval-why', request.why));
    }
    const actions = el('div', 'approval-actions');
    const run = button('btn primary', 'Run once');
    const skip = button('btn tonal', "Don't run");
    const runAll = button('btn ghost', 'Allow all commands in this task');
    run.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: true }));
    skip.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: false }));
    runAll.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: true, allowAllCommands: true }));
    actions.append(run, skip, runAll);
    card.append(actions);
    return card;
  }

  const change = request.change || {};
  const counts = diffCounts(change.diff);
  const disc = el('span', 'disc disc-mint');
  disc.append(icon(change.kind === 'delete' ? 'delete' : 'edit', 16));
  head.append(disc);
  head.append(el('span', 'approval-title', change.path || 'A file'));
  head.append(el('span', 'approval-add', `+${counts.added}`));
  head.append(el('span', 'approval-remove', `−${counts.removed}`));
  head.append(el('span', 'pill pill-butter', 'Waiting for you'));
  card.append(head);
  card.append(renderDiff(change.diff, { foldKey: `approval-${item.approvalId}` }));
  const note = el('textarea', 'approval-note');
  note.placeholder = 'A reason for rejecting, so the agent knows (optional)';
  note.rows = 2;
  card.append(note);
  const actions = el('div', 'approval-actions');
  const accept = button('btn primary', 'Accept');
  const reject = button('btn tonal', 'Reject');
  accept.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: true }));
  reject.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: false, note: note.value }));
  actions.append(accept, reject);
  // Accept all covers creating and editing files, never deleting them, so a
  // deletion card does not offer it.
  if (change.kind !== 'delete') {
    const acceptAll = button('btn ghost', 'Accept all in this task');
    acceptAll.addEventListener('click', () => onDecide && onDecide(item.approvalId, { allowed: true, acceptAll: true }));
    actions.append(acceptAll);
  }
  card.append(actions);
  return card;
}
