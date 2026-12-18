// user-message.js — one message of the person in the conversation: its text and
// pictures, and two buttons that show when the pointer is over it. "Edit" turns the
// text into a box; "Go back to here" takes the chat back (rewind-view.js).

import { icon } from './assets/icons.js';
import { button, el } from './settings-parts.js';

function tool(name, iconName, onClick) {
  const node = button('icon-btn', undefined, onClick);
  node.setAttribute('aria-label', name);
  node.title = name;
  node.append(icon(iconName, 16));
  return node;
}

// rewind: { after(item), edit(item, text, files), back(item) }, or null where it is not offered.
export function buildUserMessage(item, rewind = null) {
  const root = el('div', 'msg-user');
  const bubble = el('div', 'msg-user-text', item.text);
  root.append(bubble);
  if (Array.isArray(item.images) && item.images.length > 0) {
    const strip = el('div', 'msg-user-images');
    for (const url of item.images) {
      const img = document.createElement('img');
      img.className = 'msg-user-image';
      img.src = url;
      img.alt = 'Attached picture';
      strip.append(img);
    }
    root.append(strip);
  }
  if (item.note) {
    root.classList.add('waiting');
    root.append(el('div', 'msg-user-note', item.note));
    return root;
  }
  if (rewind === null) return root;

  const tools = el('div', 'msg-user-tools');
  const edit = tool('Edit this message', 'edit', () => openEditor());
  tools.append(edit, tool('Go back to here', 'undo', () => rewind.back(item)));
  root.append(tools);

  function openEditor() {
    const after = rewind.after(item);
    const box = el('form', 'msg-edit');
    const area = el('textarea');
    area.value = item.text;
    area.setAttribute('aria-label', 'Edit this message');
    const grow = () => {
      area.style.height = 'auto';
      area.style.height = `${Math.min(area.scrollHeight, 320)}px`;
    };
    const note = el('p', 'msg-edit-note', after.note);
    const send = button('btn primary', 'Send');
    send.type = 'submit';
    const closeEditor = () => {
      box.remove();
      root.classList.remove('editing');
      edit.focus();
    };
    const actions = el('div', 'dialog-actions');
    actions.append(button('btn ghost', 'Cancel', closeEditor), send);
    const files = after.changes > 0 ? el('input') : null;
    box.append(area, note);
    if (files !== null) {
      files.type = 'checkbox';
      files.checked = true;
      const row = el('label', 'check-row');
      row.append(files, document.createTextNode(after.undo));
      box.append(row);
    }
    box.append(actions);
    box.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = area.value.trim();
      if (text === '' || send.disabled) return;
      send.disabled = true;
      if (!await rewind.edit(item, text, files !== null && files.checked)) send.disabled = false;
    });
    area.addEventListener('input', grow);
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation(); // Esc would stop the run
        closeEditor();
      } else if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        box.requestSubmit();
      }
    });
    root.classList.add('editing');
    root.append(box);
    grow();
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }
  return root;
}
