// rewind-view.js — editing one of the person's messages and going back in the chat.
//
// Both cut the chat before the message (task-actions.js, rewind). An edited message
// is sent again right away, with its pictures; going back puts the text into the
// message box and waits. The changes Qwen made to files since then can go back too.

import { clearWhenClosed } from './motion.js';
import { button, el } from './settings-parts.js';

const files = (n) => (n === 1 ? 'the file change' : `the ${n} file changes`);

// What lies after a message: the changes that still stand, and whether commands ran.
// items: the whole conversation of the store; changes: the task's change list.
export function afterMessage(items, item, changes) {
  const persons = items.filter((i) => i.kind === 'user' && !i.note);
  const n = persons.findIndex((i) => i.id === item.id);
  const rest = items.slice(items.findIndex((i) => i.id === item.id) + 1);
  const tools = rest.flatMap((i) => (i.kind === 'tool-group' ? i.items : i.kind === 'tool' ? [i] : []));
  const calls = new Set(tools.map((t) => t.callId));
  const standing = changes.filter((c) => c.status === 'applied');
  const changed = standing.filter((c) => n === 0 || calls.has(c.callId)).length;
  const commands = tools.some((t) => t.name === 'run_command');
  return {
    n,
    changes: changed,
    // Changes of an older version of the app, which did not note where they belong.
    unknown: n === 0 ? 0 : standing.filter((c) => !c.callId).length,
    commands,
    undo: `Also undo ${files(changed)} he made after it`,
    note: `Everything after this message leaves the chat.${commands ? ' What his commands changed stays.' : ''}`,
  };
}

// What could not go back, in one sentence, or null.
export function leftOver(result) {
  const parts = [];
  if (result.failed.length > 0) parts.push(`${result.failed.map((f) => f.path).join(', ')} ${result.failed.length === 1 ? 'was' : 'were'} changed again afterwards and ${result.failed.length === 1 ? 'stays' : 'stay'} as ${result.failed.length === 1 ? 'it is' : 'they are'}.`);
  if (result.unknown > 0) parts.push('Changes from before this version of the app stay. You can undo them in the changes panel.');
  return parts.length > 0 ? parts.join(' ') : null;
}

export function createRewind({ agent, backdrop, manager, ctx, composer }) {
  let mine = false; // this window goes back itself, so it needs no news about it

  async function reload(taskId) {
    const loaded = await manager.reload(taskId);
    if (taskId === ctx.getSelectedTaskId() && loaded && loaded.ok) ctx.setOpenTaskData(loaded);
  }

  const after = (item) => {
    const data = ctx.getOpenTaskData();
    return afterMessage(manager.activeEntry().store.snapshot().items, item, data && Array.isArray(data.changes) ? data.changes : []);
  };

  async function cut(item, options) {
    const taskId = ctx.getSelectedTaskId();
    mine = true;
    try {
      ctx.setNoticeError(null);
      const result = await agent.rewind(taskId, after(item).n, { ...options, text: item.text });
      if (!result.ok) {
        ctx.setNoticeError(result.reason);
        ctx.render();
        return null;
      }
      if (ctx.getSelectedTaskId() !== taskId) return null; // another task was opened meanwhile
      await reload(taskId);
      if (options.files) ctx.setNoticeError(leftOver(result));
      return result;
    } finally {
      mine = false;
    }
  }

  // True when the edited message is on its way.
  async function edit(item, text, undo) {
    const result = await cut(item, { files: undo, newText: text });
    if (result === null) return false;
    const left = undo ? leftOver(result) : null;
    await composer.sendInstead(text, result.images);
    if (left !== null) {
      ctx.setNoticeError(left);
      ctx.render();
    }
    return true;
  }

  function back(item) {
    const what = after(item);
    const dialog = el('div', 'dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Go back to this message');
    const running = ctx.isRunning() ? 'Qwen stops what he is doing. ' : '';
    dialog.append(
      el('h2', 'dialog-title', 'Go back to this message'),
      el('p', 'dialog-text', `${running}This message goes back into the message box, and everything after it leaves the chat. It can't be brought back.`),
    );
    let undo = null;
    if (what.changes > 0) {
      undo = el('input');
      undo.type = 'checkbox';
      undo.checked = true;
      const row = el('label', 'check-row');
      row.append(undo, document.createTextNode(what.undo));
      dialog.append(row);
    }
    if (what.commands) dialog.append(el('p', 'dialog-note', 'What his commands changed stays as it is.'));
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.hidden = true;
      clearWhenClosed(backdrop);
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const go = button('btn primary', 'Go back', async () => {
      go.disabled = true;
      const result = await cut(item, { files: undo !== null && undo.checked });
      close();
      if (result !== null) composer.put(result.text, result.images);
      ctx.render();
    });
    const actions = el('div', 'dialog-actions');
    actions.append(button('btn ghost', 'Cancel', close), go);
    dialog.append(actions);
    backdrop.textContent = '';
    backdrop.append(dialog);
    backdrop.hidden = false;
    document.addEventListener('keydown', onKey, true);
    go.focus();
  }

  return {
    after, edit, back,
    // Another window went back in this task: its chat is read again.
    onEvent(event) {
      if (event.type !== 'rewound') return false;
      if (!mine) reload(event.taskId).then(() => ctx.render());
      return true;
    },
  };
}
