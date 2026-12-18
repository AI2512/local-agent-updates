// diff-view.js — the diff of a change, shared by the approval card and the
// changes panel. Built from DOM nodes and textContent.
//
// renderDiff(diff, options) returns a div with one section per hunk: every
// line shows its number in the old and the new text, a + or − sign, added
// lines are mint and removed lines rose. A diff longer than 40 lines starts
// folded: the first 40 lines show and a button reveals the rest. The open
// state lives in this module, keyed by options.foldKey, so a rebuild keeps
// what the person opened. diffCounts(diff) is the "+12 −3" of a change.

const FOLD_AT = 40;
const expandedKeys = new Set();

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

export function diffCounts(diff) {
  if (!diff || typeof diff !== 'object') return { added: 0, removed: 0 };
  return {
    added: typeof diff.added === 'number' ? diff.added : 0,
    removed: typeof diff.removed === 'number' ? diff.removed : 0,
  };
}

export function renderDiff(diff, options = {}) {
  const wrap = el('div', 'diff');
  const hunks = diff && Array.isArray(diff.hunks) ? diff.hunks : [];
  const rows = [];
  for (const hunk of hunks) {
    let oldNo = typeof hunk.oldStart === 'number' ? hunk.oldStart : 1;
    let newNo = typeof hunk.newStart === 'number' ? hunk.newStart : 1;
    for (const line of hunk.lines || []) {
      const row = el('div', `diff-line diff-${line.type}`);
      const numbers = el('span', 'diff-nums');
      numbers.append(el('span', 'diff-no diff-no-old', line.type === 'add' ? '' : String(oldNo)));
      numbers.append(el('span', 'diff-no diff-no-new', line.type === 'remove' ? '' : String(newNo)));
      row.append(numbers);
      row.append(el('span', 'diff-sign', line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ''));
      row.append(el('span', 'diff-text', line.text));
      rows.push(row);
      if (line.type !== 'add') oldNo++;
      if (line.type !== 'remove') newNo++;
    }
  }

  const foldKey = typeof options.foldKey === 'string' && options.foldKey !== '' ? options.foldKey : null;
  const foldable = options.fold !== false && rows.length > FOLD_AT;
  if (!foldable) {
    for (const row of rows) wrap.append(row);
    return wrap;
  }

  const rest = el('div', 'diff-rest');
  for (let i = FOLD_AT; i < rows.length; i++) rest.append(rows[i]);
  const toggle = button('diff-toggle');
  let open = foldKey !== null && expandedKeys.has(foldKey);
  const apply = () => {
    toggle.textContent = open ? 'Show fewer lines' : `Show all ${rows.length} lines`;
    rest.hidden = !open;
  };
  toggle.addEventListener('click', () => {
    open = !open;
    if (foldKey !== null) {
      if (open) expandedKeys.add(foldKey);
      else expandedKeys.delete(foldKey);
    }
    apply();
  });
  for (let i = 0; i < FOLD_AT; i++) wrap.append(rows[i]);
  wrap.append(toggle, rest);
  apply();
  return wrap;
}