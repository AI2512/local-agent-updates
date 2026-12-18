// closest.js — helps an edit that did not match. When old_text is not in the
// file, the model usually copied it slightly wrong: other spaces, a line that
// changed since it read the file, or the line numbers read_file puts in front.
// closestPlace finds where it probably meant and shows the real text there, so
// the next try can copy it instead of reading the whole file again.

const MAX_SHOWN = 40;
const MIN_SHARE = 0.4; // this share of the lines must be the same to count as "close"

const squeeze = (line) => line.trim().replace(/\s+/g, ' ');

// Line numbers (from 1) where the text occurs, at most `max` of them.
export function occurrenceLines(text, needle, max = 8) {
  const found = [];
  let line = 1;
  let from = 0;
  for (let i = text.indexOf(needle); i !== -1 && found.length < max; i = text.indexOf(needle, i + needle.length)) {
    for (let k = from; k < i; k++) if (text[k] === '\n') line++;
    from = i;
    found.push(line);
  }
  return found;
}

// A sentence or two for the model, or '' when nothing in the file is close.
export function closestPlace(text, oldText) {
  const wanted = oldText.replace(/\n+$/, '').split('\n');
  const full = wanted.filter((l) => l.trim() !== '');
  if (full.length === 0) return '';
  if (full.every((l) => /^\s*\d+ {2}/.test(l))) {
    return 'old_text has the line numbers of read_file in front of its lines. Leave them out: they are not in the file.';
  }
  const lines = text.split('\n');
  const want = wanted.map(squeeze);
  const have = lines.map(squeeze);
  const weight = full.length;
  // Only places where some wanted line really is are worth scoring.
  const at = new Map();
  have.forEach((l, i) => {
    if (l === '') return;
    if (at.has(l)) at.get(l).push(i);
    else at.set(l, [i]);
  });
  const scores = new Map();
  want.forEach((l, offset) => {
    if (l === '') return;
    for (const i of at.get(l) || []) scores.set(i - offset, (scores.get(i - offset) || 0) + 1);
  });
  let best = null;
  for (const [start, score] of scores) if (best === null || score > best.score) best = { start, score };
  if (best === null || best.score / weight < MIN_SHARE) return '';
  const first = Math.max(0, best.start);
  const last = Math.min(lines.length, best.start + want.length, first + MAX_SHOWN);
  const why = best.score === weight ? 'It differs only in its spaces or tabs.' : `${best.score} of ${weight} lines are the same.`;
  const where = first + 1 === last ? `line ${last}` : `lines ${first + 1} to ${last}`;
  return `The closest place is ${where}. ${why} The file has there, exactly:\n${lines.slice(first, last).join('\n')}`;
}
