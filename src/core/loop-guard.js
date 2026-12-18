// loop-guard.js — notices when a reply has turned into a loop.
//
// A quantized model can fall into a loop: the same few short lines again and
// again ("Let me write." "OK." "Emit."), in its thinking or in its text, and
// the tool call never comes. Once that held a task for hours and filled the
// model's memory. createLoopGuard() is fed the stream as it arrives, thinking
// and text apart, and push() answers true once the recent part of either is a
// loop: among the lines with letters in the last WINDOW characters, at least
// MIN_LINES lines, short on average, and few of them different.
//
// Real work does not look like that: code goes into tool-call arguments, which
// are not fed here, and ordinary thinking and answers repeat few whole lines.

const WINDOW = 4000;
const CHECK_EVERY = 400;
const MIN_LINES = 60;
const MAX_DISTINCT_SHARE = 0.25;
const MAX_AVERAGE_LENGTH = 40;

export function isLooping(text) {
  const recent = String(text).slice(-WINDOW);
  const lines = recent.split('\n').map((l) => l.trim().toLowerCase()).filter((l) => /\p{L}/u.test(l));
  if (lines.length < MIN_LINES) return false;
  const average = lines.reduce((sum, l) => sum + l.length, 0) / lines.length;
  if (average > MAX_AVERAGE_LENGTH) return false;
  return new Set(lines).size <= lines.length * MAX_DISTINCT_SHARE;
}

export function createLoopGuard() {
  const parts = { thinking: '', text: '' };
  const checked = { thinking: 0, text: 0 };
  return {
    // kind is "thinking" or "text"; answers true once that part loops.
    push(kind, piece) {
      if (!(kind in parts) || typeof piece !== 'string') return false;
      parts[kind] = (parts[kind] + piece).slice(-WINDOW * 2);
      checked[kind] += piece.length;
      if (checked[kind] < CHECK_EVERY) return false;
      checked[kind] = 0;
      return isLooping(parts[kind]);
    },
  };
}
