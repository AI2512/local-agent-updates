// task-menu.js — what can be done with a task in the left column: rename it or
// delete it. openTaskMenu(anchor, task, running) shows the menu at the button.

import { icon } from './assets/icons.js';
import { openSmallDialog } from './small-dialog.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createTaskMenu({ agent, backdrop, refresh }) {
  let closeMenu = () => {};

  function rename(task) {
    let input = null;
    openSmallDialog({
      backdrop,
      title: 'Rename task',
      build(dialog) {
        input = document.createElement('input');
        input.className = 'dialog-input';
        input.type = 'text';
        input.maxLength = 60;
        input.value = task.title;
        input.setAttribute('aria-label', 'Name of the task');
        dialog.append(input);
        setTimeout(() => input.select && input.select(), 0);
        return input;
      },
      action: {
        text: 'Rename', className: 'primary',
        async run() {
          const result = await agent.renameTask(task.id, input.value);
          if (result.ok) await refresh();
          return result;
        },
      },
    });
  }

  function remove(task, running) {
    openSmallDialog({
      backdrop,
      title: 'Delete task?',
      build(dialog) {
        dialog.append(el('div', 'dialog-path', task.title));
        dialog.append(el('p', 'dialog-text', `${running ? 'This task is running and will be stopped. ' : ''}Its conversation is deleted for good. Files it changed stay as they are, but you can no longer undo its changes from here.`));
      },
      action: {
        text: 'Delete task', className: 'danger',
        async run() {
          const result = await agent.removeTask(task.id);
          if (result.ok) await refresh();
          return result;
        },
      },
    });
  }

  function open(anchor, task, running) {
    closeMenu();
    const menu = el('div', 'menu');
    menu.setAttribute('role', 'menu');
    const items = [['edit', 'Rename', () => rename(task)], ['delete', 'Delete', () => remove(task, running)]].map(([iconName, text, run]) => {
      const item = el('button', 'menu-item');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.append(icon(iconName, 16), el('span', null, text));
      item.addEventListener('click', () => {
        closeMenu();
        run();
      });
      return item;
    });
    menu.append(...items);
    document.body.append(menu);
    const at = anchor.getBoundingClientRect();
    const height = menu.offsetHeight;
    const below = at.bottom + 4 + height <= window.innerHeight;
    menu.style.left = `${Math.round(at.left)}px`;
    menu.style.top = `${Math.round(below ? at.bottom + 4 : at.top - 4 - height)}px`;
    anchor.setAttribute('aria-expanded', 'true');

    function onKey(event) {
      const i = items.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        closeMenu();
        anchor.focus();
      } else if (event.key === 'ArrowDown') items[(i + 1) % items.length].focus();
      else if (event.key === 'ArrowUp') items[(i + items.length - 1) % items.length].focus();
      else if (event.key === 'Tab') {
        closeMenu();
        return;
      } else return;
      // Esc belongs to the menu here; in the window it stops the task.
      event.preventDefault();
      event.stopPropagation();
    }
    function onOutside(event) {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) closeMenu();
    }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onOutside, true);
    closeMenu = () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onOutside, true);
      anchor.setAttribute('aria-expanded', 'false');
      menu.remove();
      closeMenu = () => {};
    };
    items[0].focus();
  }

  return { open, close: () => closeMenu() };
}
