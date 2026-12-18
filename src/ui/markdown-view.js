// markdown-view.js — renders parsed Markdown blocks into DOM nodes.
//
// Everything is built from document nodes and textContent, never innerHTML,
// so HTML in the model's text is plain text. A code block gets a Copy button;
// a link shows its text with the address visible and does not open.
//
// A growing answer is drawn again many times. Blocks that did not change keep
// their nodes, and the last one is refilled in place, so a selection, a Copy
// button and a running animation survive the next words.

import { parseMarkdown } from './markdown.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderInline(nodes, into) {
  for (const node of nodes) {
    if (node.type === 'text') {
      into.append(document.createTextNode(node.text));
    } else if (node.type === 'code') {
      into.append(el('code', 'md-code', node.text));
    } else if (node.type === 'strong') {
      const strong = el('strong');
      renderInline(node.children, strong);
      into.append(strong);
    } else if (node.type === 'link') {
      const link = el('span', 'md-link');
      link.append(document.createTextNode(node.text));
      link.append(el('span', 'md-link-href', node.href));
      into.append(link);
    }
  }
}

const codeNodes = new WeakMap(); // a code block's node -> its <code>

function renderCodeBlock(block) {
  const wrap = el('div', 'code-block');
  const head = el('div', 'code-head');
  if (block.lang) head.append(el('span', 'code-lang', block.lang));
  const copy = el('button', 'btn ghost code-copy', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', () => {
    if (navigator.clipboard) navigator.clipboard.writeText(codeNodes.get(wrap).textContent);
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  });
  head.append(copy);
  wrap.append(head);
  const pre = el('pre', 'code-pre');
  const code = el('code', null, block.text);
  codeNodes.set(wrap, code);
  pre.append(code);
  wrap.append(pre);
  return wrap;
}

function renderList(block, list = el(block.ordered ? 'ol' : 'ul', 'md-list')) {
  for (const item of block.items) {
    const li = el('li');
    if (item.children.length > 0) renderInline(item.children, li);
    for (const nested of item.blocks) {
      li.append(renderBlock(nested));
    }
    list.append(li);
  }
  return list;
}

function renderTable(block) {
  const table = el('table', 'md-table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const cell of block.header) {
    const th = el('th');
    renderInline(cell, th);
    headRow.append(th);
  }
  thead.append(headRow);
  table.append(thead);
  const tbody = el('tbody');
  for (const row of block.rows) {
    const tr = el('tr');
    for (const cell of row) {
      const td = el('td');
      renderInline(cell, td);
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  return table;
}

function renderBlock(block) {
  switch (block.type) {
    case 'paragraph': {
      const p = el('p', 'md-p');
      renderInline(block.children, p);
      return p;
    }
    case 'heading': {
      const h = el(`h${Math.min(6, Math.max(1, block.level))}`, 'md-heading');
      renderInline(block.children, h);
      return h;
    }
    case 'code':
      return renderCodeBlock(block);
    case 'list':
      return renderList(block);
    case 'table':
      return renderTable(block);
    default:
      return el('p', 'md-p');
  }
}

// Gives an existing node the new content of its block, when it is the same
// kind of block; false when a new node is needed.
function refill(node, old, block) {
  if (old.type !== block.type) return false;
  if (block.type === 'code' && old.lang === block.lang) {
    codeNodes.get(node).textContent = block.text;
    return true;
  }
  if (block.type === 'paragraph' || (block.type === 'heading' && old.level === block.level)) {
    node.textContent = '';
    renderInline(block.children, node);
    return true;
  }
  if (block.type === 'list' && old.ordered === block.ordered) {
    node.textContent = '';
    renderList(block, node);
    return true;
  }
  return false;
}

const drawn = new WeakMap(); // container -> [{ key, block, node }]

// Draws the Markdown into the container, keeping what is already right.
export function renderMarkdown(container, text) {
  const before = drawn.get(container);
  if (!before) container.textContent = '';
  const old = before || [];
  const next = parseMarkdown(text).map((block, i) => {
    const key = JSON.stringify(block);
    const was = old[i];
    if (was && was.key === key) return was;
    if (was && refill(was.node, was.block, block)) return { key, block, node: was.node };
    const node = renderBlock(block);
    if (was) was.node.replaceWith(node);
    else {
      container.append(node);
      // A new block in an answer that is being written.
      if (before) node.classList.add('enter-soft');
    }
    return { key, block, node };
  });
  for (const gone of old.slice(next.length)) gone.node.remove();
  drawn.set(container, next);
}