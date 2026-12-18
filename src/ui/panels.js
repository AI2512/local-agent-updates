// panels.js — the plan strip above the composer and the notices below it. Plain DOM,
// no store. The home screen, for when no task is open, is home-view.js.
//
// The plan is drawn by plan-view.js. The notices carry every state a finished task can
// end in: the step limit asks to continue, a lost connection says the accepted changes
// are saved and offers Try again, a stop says "Stopped." and points at the message box,
// and a folder that vanished from disk is named with Remove from list.

import { icon } from './assets/icons.js';
import { createPlanView } from './plan-view.js';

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

// A notice is a line of text with an optional action button on the right.
function notice(className, text, action) {
  const node = el('div', `notice ${className}`);
  node.append(el('span', 'notice-text', text));
  if (action) node.append(action);
  return node;
}

export function createPanels({
  planEl,
  noticesEl,
  onResume,
  onDismissError,
  onFocusComposer,
  onRemoveFolder,
  onDontContinue,
  onLine = () => {}, // 'start', 'leave' or 'front': the tasks that wait in line
  memory = null, // keeps whether the plan is folded
}) {
  let noticesKey = null;
  const plan = createPlanView({ root: planEl, memory });

  function renderNotices(snapshot, noticeError, opts = {}) {
    // Drawn only when something changed: a button that is replaced between
    // press and release loses the click.
    const key = JSON.stringify([snapshot.memory && snapshot.memory.shortened, noticeError, opts, snapshot.running, snapshot.lastEnd]);
    if (key === noticesKey) return;
    noticesKey = key;
    noticesEl.textContent = '';
    if (snapshot.memory && snapshot.memory.shortened) {
      noticesEl.append(notice('notice-sky', 'The conversation was shortened to fit the model’s memory.'));
    }
    if (noticeError !== null) {
      const node = notice('notice-rose', noticeError);
      const close = button('icon-btn');
      close.append(el('span', 'visually-hidden', 'Dismiss'), icon('close', 16));
      close.addEventListener('click', onDismissError);
      node.append(close);
      noticesEl.append(node);
    }
    // A folder that is no longer on disk: the agent cannot work in it, so the
    // person is told which one and offered to remove it from the list.
    const missing = Array.isArray(opts.missingFolders) ? opts.missingFolders : [];
    for (const folder of missing) {
      if (!folder || typeof folder.path !== 'string') continue;
      const remove = button('btn tonal', 'Remove from list');
      remove.addEventListener('click', () => onRemoveFolder && onRemoveFolder(folder.id));
      noticesEl.append(notice('notice-rose',
        `${folder.path} can't be found. It may have been moved or the drive is disconnected.`, remove));
    }
    if (opts.line) {
      const node = notice('notice-butter', opts.line.text);
      for (const [text, step] of [[opts.line.second, 'front'], [opts.line.button, opts.line.step]]) {
        if (!text) continue;
        const act = button('btn tonal', text);
        act.addEventListener('click', () => onLine(step));
        node.append(act);
      }
      noticesEl.append(node);
    }
    const end = snapshot.lastEnd;
    // The model crashed and this task goes on by itself (auto-continue.js).
    if (opts.continuing === true && !snapshot.running) {
      const dont = button('btn tonal', "Don't continue");
      dont.addEventListener('click', () => onDontContinue && onDontContinue());
      noticesEl.append(notice('notice-butter', 'Qwen4 stopped working. This task goes on by itself as soon as Qwen4 is back.', dont));
      return;
    }
    // A task that was still running when the app closed or crashed: after a
    // restart nothing offers to continue it, so it gets one here.
    if (opts.interrupted === true && !snapshot.running) {
      const cont = button('btn tonal', 'Continue');
      cont.addEventListener('click', onResume);
      noticesEl.append(notice('notice-butter',
        'The task was interrupted — it was still running when the app closed. Continue where it left off?', cont));
    } else if (end && end.reason === 'limit') {
      const cont = button('btn tonal', 'Continue');
      cont.addEventListener('click', onResume);
      noticesEl.append(notice('notice-butter', 'The agent has taken 60 steps. Let it continue?', cont));
    } else if (end && end.reason === 'error') {
      const detail = typeof end.detail === 'string' ? end.detail : '';
      const lost = end.connectionLost === true || /connection/i.test(detail);
      if (lost) {
        const again = button('btn tonal', 'Try again');
        again.addEventListener('click', onResume);
        noticesEl.append(notice('notice-rose', 'Lost connection to Qwen4. Changes you accepted are saved.', again));
      } else {
        noticesEl.append(notice('notice-rose',
          `The task ended with an error.${detail !== '' ? ` ${detail}` : ''}`));
      }
    } else if (end && end.reason === 'stopped') {
      const write = button('btn tonal', 'Write another message');
      write.addEventListener('click', onFocusComposer);
      noticesEl.append(notice('notice-sky', 'Stopped.', write));
    }
  }

  return { renderPlan: plan.render, renderNotices };
}