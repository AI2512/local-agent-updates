// diff.js — line diff.
//
// diffLines(oldText, newText) returns { added, removed, hunks }. Each hunk has
// 3 lines of context and the 1-based line it starts at in the old and the new
// text. The common prefix and suffix are trimmed first, so a 5,000-line file
// with a few edits diffs in a few milliseconds. Only a middle that is huge on
// both sides at once falls back to "remove all, add all".

const CONTEXT = 3;
const MAX_DP_CELLS = 4_000_000;

// Lines of text, without the empty piece a trailing newline leaves behind.
// CRLF is treated as LF, so the diff does not depend on line endings.
function splitLines(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// The edit script between two line lists: same, add and remove steps in order.
function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return b.map((text) => ({ t: 'add', text }));
  if (m === 0) return a.map((text) => ({ t: 'remove', text }));

  if (n * m <= MAX_DP_CELLS) return dpOps(a, b);
  return patienceOps(a, b);
}

function dpOps(a, b) {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      ops.push({ t: 'remove', text: a[i] });
      i += 1;
    } else {
      ops.push({ t: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ t: 'remove', text: a[i++] });
  while (j < m) ops.push({ t: 'add', text: b[j++] });
  return ops;
}

// A middle too big for the table: anchor on lines that appear exactly once on
// both sides, keep the longest increasing run of those anchors, and work on
// the gaps between them. A gap with no anchors left is a rewrite.
function patienceOps(a, b) {
  const countA = new Map();
  for (const line of a) countA.set(line, (countA.get(line) || 0) + 1);
  const countB = new Map();
  for (const line of b) countB.set(line, (countB.get(line) || 0) + 1);

  const posA = new Map();
  for (let i = 0; i < a.length; i++) {
    if (countA.get(a[i]) === 1) posA.set(a[i], i);
  }
  const pairs = [];
  for (let j = 0; j < b.length; j++) {
    const line = b[j];
    if (countB.get(line) !== 1) continue;
    const i = posA.get(line);
    if (i !== undefined) pairs.push([i, j]);
  }
  pairs.sort((x, y) => x[0] - y[0]);

  // Longest increasing run of b indexes among the pairs, patience sort.
  const tailIdx = [];
  const prev = new Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const j = pairs[k][1];
    let lo = 0;
    let hi = tailIdx.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tailIdx[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tailIdx[lo - 1];
    tailIdx[lo] = k;
  }
  const anchors = [];
  let k = tailIdx.length > 0 ? tailIdx[tailIdx.length - 1] : -1;
  while (k !== -1) {
    anchors.push(pairs[k]);
    k = prev[k];
  }
  anchors.reverse();

  // No unique lines in common: the middle is a rewrite.
  if (anchors.length === 0) {
    return [
      ...a.map((text) => ({ t: 'remove', text })),
      ...b.map((text) => ({ t: 'add', text })),
    ];
  }

  function gapOps(x, y) {
    if (x.length === 0 && y.length === 0) return [];
    if (x.length === 0) return y.map((text) => ({ t: 'add', text }));
    if (y.length === 0) return x.map((text) => ({ t: 'remove', text }));
    if (x.length * y.length <= MAX_DP_CELLS) return dpOps(x, y);
    return patienceOps(x, y);
  }

  const ops = [];
  let ai = 0;
  let bi = 0;
  for (const [i, j] of anchors) {
    ops.push(...gapOps(a.slice(ai, i), b.slice(bi, j)));
    ops.push({ t: 'same', text: a[i] });
    ai = i + 1;
    bi = j + 1;
  }
  ops.push(...gapOps(a.slice(ai), b.slice(bi)));
  return ops;
}

// Group the edit script into hunks: a change joins the previous hunk when at
// most 2 * CONTEXT unchanged lines sit between them, so the context never
// overlaps.
function buildResult(ops) {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.t === 'add') added += 1;
    else if (op.t === 'remove') removed += 1;
  }

  const changeIndexes = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].t !== 'same') changeIndexes.push(i);
  }
  if (changeIndexes.length === 0) return { added, removed, hunks: [] };

  const groups = [];
  let group = [changeIndexes[0]];
  for (let k = 1; k < changeIndexes.length; k++) {
    const gap = changeIndexes[k] - changeIndexes[k - 1] - 1;
    if (gap <= 2 * CONTEXT) group.push(changeIndexes[k]);
    else {
      groups.push(group);
      group = [changeIndexes[k]];
    }
  }
  groups.push(group);

  const hunks = [];
  for (const g of groups) {
    const start = Math.max(0, g[0] - CONTEXT);
    const end = Math.min(ops.length, g[g.length - 1] + CONTEXT + 1);
    let oldPos = 0;
    let newPos = 0;
    for (let i = 0; i < start; i++) {
      if (ops[i].t !== 'add') oldPos += 1;
      if (ops[i].t !== 'remove') newPos += 1;
    }
    hunks.push({
      oldStart: oldPos + 1,
      newStart: newPos + 1,
      lines: ops.slice(start, end).map((op) => ({
        type: op.t === 'same' ? 'same' : op.t === 'add' ? 'add' : 'remove',
        text: op.text,
      })),
    });
  }
  return { added, removed, hunks };
}

export function diffLines(oldText, newText) {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ t: 'same', text: a[i] });
  ops.push(...lcsOps(a.slice(start, endA), b.slice(start, endB)));
  for (let i = endA; i < a.length; i++) ops.push({ t: 'same', text: a[i] });
  return buildResult(ops);
}