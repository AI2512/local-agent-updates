// glob.js — the glob a search may narrow itself with.
//
// A glob is written over a path with forward slashes. "*" stays inside one
// folder, "**" crosses folders and may stand for none at all, and "?" is one
// character. Nothing else is special: a regular expression in a glob is just
// text. A glob is also limited, because the model can send a long one and the
// search would then match nothing and say nothing.

const MAX_LENGTH = 100;
const MAX_WILDCARDS = 6;

// Why is this glob refused? Null when it is a form we accept.
export function globProblem(pattern) {
  if (typeof pattern !== 'string') return 'The glob is not text.';
  if (pattern.length === 0) return 'The glob is empty.';
  if (pattern.length > MAX_LENGTH) {
    return `The glob is ${pattern.length} characters long; at most ${MAX_LENGTH} are allowed.`;
  }
  const wildcards = (pattern.match(/[*?]/g) || []).length;
  if (wildcards > MAX_WILDCARDS) {
    return `The glob has ${wildcards} wildcards; at most ${MAX_WILDCARDS} are allowed.`;
  }
  return null;
}

// One part of the glob, with no folders in it.
function partToRegExp(part) {
  let out = '';
  for (const ch of part) {
    if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[.*+^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

// The regular expression a glob stands for, matched against a whole path with
// forward slashes and ignoring case.
export function globToRegExp(pattern) {
  const parts = pattern.split('/');
  let out = '';
  let afterStar = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const star = part === '**';
    if (i > 0 && !afterStar) out += '/';
    out += star ? (i === parts.length - 1 ? '.*' : '(?:[^/]+/)*') : partToRegExp(part);
    afterStar = star;
  }
  return new RegExp(`^${out}$`, 'i');
}