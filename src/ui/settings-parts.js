// settings-parts.js — what the pages of Settings are made of: a white card with
// rows. A row has a name, one plain sentence, and a switch or a button at its
// right; what only some people want to know is behind "Details".

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(className, text, onClick) {
  const node = el('button', className, text);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

export function card(page, title) {
  const group = el('section', 'set-group');
  if (title) group.append(el('h3', 'set-label', title));
  const box = el('div', 'set-card');
  group.append(box);
  page.append(group);
  return box;
}

let ids = 0;

function words(name, about) {
  const box = el('span', 'set-words');
  const title = el('span', 'set-name', name);
  ids += 1;
  title.id = `set-name-${ids}`;
  box.append(title);
  if (about) {
    const line = el('span', 'set-about', about);
    line.id = `set-about-${ids}`;
    box.append(line);
  }
  return { box, name: title, about: about ? box.children[1] : null };
}

function details(text) {
  const more = el('details', 'set-more');
  more.append(el('summary', null, 'Details'), el('p', null, text));
  return more;
}

// A row with something at its right. Returns the row, and the parts whose words can change.
export function row(box, { name, about = '', more = '', end = [] }) {
  const root = el('div', 'set-row');
  const main = el('div', 'set-main');
  const text = words(name, about);
  main.append(text.box, ...end);
  root.append(main);
  if (more) root.append(details(more));
  box.append(root);
  return { root, name: text.name, about: text.about };
}

// A row with a switch. change(on) answers whether it was saved; when it was not,
// the switch goes back.
export function switchRow(box, { name, about = '', more = '', on, change }) {
  const root = el('div', 'set-row');
  const main = el('label', 'set-main');
  const text = words(name, about);
  const input = el('input', 'switch');
  input.type = 'checkbox';
  input.checked = on;
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-labelledby', text.name.id);
  if (text.about) input.setAttribute('aria-describedby', text.about.id);
  input.addEventListener('change', async () => {
    const saved = await change(input.checked);
    if (saved === false) input.checked = !input.checked;
  });
  main.append(text.box, input);
  root.append(main);
  if (more) root.append(details(more));
  box.append(root);
  return { root, input };
}

// One of two, as in the folder dialog.
export function choice(name, options, value, onPick) {
  const box = el('div', 'choice');
  for (const [id, text] of options) {
    const label = el('label');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = name;
    radio.value = id;
    radio.checked = id === value;
    radio.addEventListener('change', () => { if (radio.checked) onPick(id, radio); });
    label.append(radio, document.createTextNode(text));
    box.append(label);
  }
  return box;
}

// A text to take along, such as a folder or a key.
export function copyButton(text, label = 'Copy') {
  const node = button('btn tonal', label, async () => {
    const value = typeof text === 'function' ? text() : text;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = el('textarea');
      area.value = value;
      node.after(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    node.textContent = 'Copied';
    setTimeout(() => { node.textContent = label; }, 2000);
  });
  return node;
}
