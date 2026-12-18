// phone.js — the phone's own touches on top of the PC window's code: the menu
// button that slides the folders and tasks in, and the picture button (the
// window takes pictures by paste or drop; here they come from the gallery and
// are handed over as a drop).

import { icon } from '/ui/assets/icons.js';

const app = document.getElementById('app');
const sidebar = document.getElementById('sidebar');
const scrim = document.getElementById('phone-scrim');
const menu = document.getElementById('phone-menu');
const attach = document.getElementById('phone-attach');
const file = document.getElementById('phone-file');
const input = document.getElementById('composer-input');

menu.append(icon('more', 18));
attach.append(icon('add', 18));

function setDrawer(open) {
  app.classList.toggle('drawer-open', open);
  scrim.hidden = !open;
}

menu.addEventListener('click', () => setDrawer(!app.classList.contains('drawer-open')));
scrim.addEventListener('click', () => setDrawer(false));
// Picking a task or a folder closes the drawer.
sidebar.addEventListener('click', (event) => {
  if (event.target.closest('.side-task-row, .side-row')) setTimeout(() => setDrawer(false), 50);
});

attach.addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  if (!file.files || file.files.length === 0) return;
  const data = new DataTransfer();
  for (const f of file.files) data.items.add(f);
  input.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  file.value = '';
});

// It starts closed: the home screen has the latest tasks and a few ways to begin.
setDrawer(false);
