// sidebar.js — the left column: the allowed folders, the tasks of the
// selected folder, and the Add folder flow.
//
// createSidebar({ agent, onSelectFolder, onSelectTask, refresh }) renders the
// list and owns the folder dialog. Each row keeps its element while the list
// changes around it, so a click during a running answer is never lost and only
// a new task moves in. The button on a task's row opens its menu (task-menu.js).
// The folder dialog: pickFolder returns the picked path, the
// person chooses access and autoRun — the switch is labelled "Run safe
// commands without asking" and carries its warning note — and addFolder adds
// it. After adding, the sidebar refreshes the state and selects the new
// folder.

import { icon } from './assets/icons.js';
import { clearWhenClosed } from './motion.js';
import { createTaskMenu } from './task-menu.js';
import { placeOf, placeText } from './line.js';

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

export function createSidebar({ agent, onSelectFolder, onSelectTask, refresh }) {
  const sideScroll = document.getElementById('side-scroll');
  const sideFoot = document.getElementById('side-foot');
  const backdrop = document.getElementById('dialog-backdrop');
  let closeDialog = () => {};
  const taskMenu = createTaskMenu({ agent, backdrop, refresh });
  const rows = new Map(); // "folder:id" or "task:id" -> { root, update }
  let shownFolder = null;

  function dotClass(state, task) {
    if (state.running.includes(task.id)) return 'running';
    if (task.status === 'done') return 'done';
    if (task.status === 'error') return 'error';
    return '';
  }

  function folderRow(id) {
    const root = button('side-row');
    const name = el('span', 'side-name');
    root.append(icon('folder', 16), name);
    root.addEventListener('click', () => onSelectFolder(id));
    return {
      root,
      update(folder, selected) {
        if (name.textContent !== folder.name) name.textContent = folder.name;
        root.title = folder.path;
        root.classList.toggle('selected', selected);
      },
    };
  }

  function taskRow(id) {
    const root = el('div', 'side-task');
    const row = button('side-task-row');
    const title = el('span', 'side-task-title');
    const dot = el('span', 'side-task-dot');
    row.append(title, dot);
    row.addEventListener('click', () => onSelectTask(id));
    const more = button('icon-btn side-task-more');
    more.append(icon('more', 16));
    more.title = 'Rename or delete';
    more.setAttribute('aria-haspopup', 'menu');
    let shown = null;
    let isRunning = false;
    more.addEventListener('click', () => taskMenu.open(more, shown, isRunning));
    root.append(row, more);
    return {
      root,
      update(task, selected, state) {
        shown = task;
        isRunning = state.running.includes(task.id);
        if (title.textContent !== task.title) {
          title.textContent = task.title;
          more.setAttribute('aria-label', `Options for the task ${task.title}`);
        }
        // A task in line shows its place instead of the dot.
        const place = placeOf(state, task.id);
        const className = place > 0 ? 'side-task-place' : `side-task-dot ${dotClass(state, task)}`;
        if (dot.className !== className) dot.className = className;
        const words = place > 0 ? placeText(place) : '';
        if (dot.textContent !== words) dot.textContent = words;
        row.classList.toggle('selected', selected);
      },
    };
  }

  function render(state, selectedFolderId, selectedTaskId) {
    const wanted = [];
    for (const folder of state.folders) {
      wanted.push([`folder:${folder.id}`, folderRow, folder, folder.id === selectedFolderId]);
      if (folder.id !== selectedFolderId) continue;
      for (const task of state.tasks.filter((t) => t.folderId === folder.id)) {
        wanted.push([`task:${task.id}`, taskRow, task, task.id === selectedTaskId]);
      }
    }
    const keep = new Set(wanted.map(([key]) => key));
    for (const [key, entry] of rows) {
      if (keep.has(key)) continue;
      entry.root.remove();
      rows.delete(key);
    }
    let prev = null;
    for (const [key, make, data, selected] of wanted) {
      let entry = rows.get(key);
      if (!entry) {
        entry = make(data.id);
        rows.set(key, entry);
        // A task that was just made moves in; a folder that opens shows its list.
        if (make === taskRow && shownFolder !== null) entry.root.classList.add(shownFolder === selectedFolderId ? 'enter' : 'enter-soft');
      }
      entry.update(data, selected, state);
      if (entry.root.parentNode !== sideScroll || entry.root.previousSibling !== prev) {
        if (prev === null) sideScroll.insertBefore(entry.root, sideScroll.firstChild);
        else prev.after(entry.root);
      }
      prev = entry.root;
    }
    shownFolder = selectedFolderId;
  }

  // ---------------------------------------------------------------- dialog

  async function addFolderFlow() {
    const picked = await agent.pickFolder();
    if (!picked || typeof picked.path !== 'string' || picked.path === '') return;
    openFolderDialog(picked.path);
  }

  function openFolderDialog(pickedPath) {
    backdrop.textContent = '';
    const dialog = el('div', 'dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.append(el('h2', 'dialog-title', 'Add folder'));
    dialog.append(el('div', 'dialog-path', pickedPath));

    const accessField = el('div', 'dialog-field');
    accessField.append(el('span', 'dialog-label', 'Access'));
    const choice = el('div', 'choice');
    const readLabel = el('label');
    const readInput = document.createElement('input');
    readInput.type = 'radio';
    readInput.name = 'folder-access';
    readInput.value = 'read';
    readLabel.append(readInput, document.createTextNode('Read only'));
    const editLabel = el('label');
    const editInput = document.createElement('input');
    editInput.type = 'radio';
    editInput.name = 'folder-access';
    editInput.value = 'edit';
    editInput.checked = true;
    editLabel.append(editInput, document.createTextNode('Read and edit'));
    choice.append(readLabel, editLabel);
    accessField.append(choice);
    dialog.append(accessField);

    const autoField = el('div', 'dialog-field');
    const checkRow = el('label', 'check-row');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = true;
    checkRow.append(check, document.createTextNode('Run safe commands without asking'));
    autoField.append(checkRow);
    autoField.append(el('p', 'dialog-note', "Turn this off for projects you downloaded and don't trust. The lock stops accidents, not harmful code."));
    dialog.append(autoField);

    const reviewField = el('div', 'dialog-field');
    const reviewRow = el('label', 'check-row');
    const reviewCheck = document.createElement('input');
    reviewCheck.type = 'checkbox';
    reviewCheck.checked = true;
    reviewRow.append(reviewCheck, document.createTextNode('Review before finishing'));
    reviewField.append(reviewRow);
    reviewField.append(el('p', 'dialog-note', 'The agent checks its own work against what you asked for before it gives its final answer. Turn this off to finish as soon as it is done.'));
    dialog.append(reviewField);

    const error = el('p', 'dialog-error');
    error.hidden = true;
    dialog.append(error);

    const actions = el('div', 'dialog-actions');
    const cancel = button('btn ghost', 'Cancel');
    const add = button('btn primary', 'Add folder');
    actions.append(cancel, add);
    dialog.append(actions);
    backdrop.append(dialog);
    backdrop.hidden = false;

    function onKey(event) {
      if (event.key === 'Escape') closeDialog();
    }
    document.addEventListener('keydown', onKey);
    closeDialog = () => {
      document.removeEventListener('keydown', onKey);
      backdrop.hidden = true;
      clearWhenClosed(backdrop);
      closeDialog = () => {};
    };
    cancel.addEventListener('click', closeDialog);

    add.addEventListener('click', async () => {
      add.disabled = true;
      const result = await agent.addFolder({
        access: readInput.checked ? 'read' : 'edit',
        autoRun: check.checked,
        review: reviewCheck.checked,
      });
      add.disabled = false;
      if (!result.ok) {
        error.hidden = false;
        error.textContent = result.reason;
        return;
      }
      closeDialog();
      await refresh();
      const folder = (await agent.getState()).folders.find((f) => f.path === pickedPath);
      if (folder) onSelectFolder(folder.id);
    });
    editInput.focus();
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeDialog();
  });

  const addBtn = button('btn ghost');
  addBtn.append(icon('add', 16), document.createTextNode('Add folder'));
  addBtn.addEventListener('click', addFolderFlow);
  sideFoot.append(addBtn);

  return { render, addFolder: addFolderFlow };
}