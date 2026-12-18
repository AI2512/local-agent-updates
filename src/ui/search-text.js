// search-text.js — finding words in a conversation, without DOM. Upper and lower
// case count the same.

// What can be found in an item: what the person sees of it, and the open parts.
export function textOf(item) {
  if (item.kind === 'user') return item.text;
  if (item.kind === 'agent') return item.text;
  if (item.kind === 'tool') return `${Object.values(item.args || {}).filter((v) => typeof v === 'string').join('\n')}\n${item.output || ''}`;
  if (item.kind === 'tool-group') return item.items.map(textOf).join('\n');
  return '';
}

export function countIn(text, words) {
  const all = text.toLowerCase();
  const needle = words.toLowerCase();
  if (needle === '') return 0;
  let n = 0;
  for (let at = all.indexOf(needle); at >= 0; at = all.indexOf(needle, at + needle.length)) n += 1;
  return n;
}

// The items with the words in them: [{ index, id, count }], first one first.
export function findInItems(items, words) {
  const found = [];
  items.forEach((item, index) => {
    const count = countIn(textOf(item), words);
    if (count > 0) found.push({ index, id: item.id, count });
  });
  return found;
}

// The line around the first place, for a list of results.
export function snippet(text, words, around = 60) {
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  if (at < 0) return '';
  const from = Math.max(0, at - around);
  const to = Math.min(text.length, at + words.length + around);
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
}
