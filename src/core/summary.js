// summary.js — the request that turns the older part of a conversation into a
// summary, and where that older part ends. context.js decides when it is made.

import { KEEP, closeOpenCalls, isPerson, withoutReasoning } from './context-fit.js';
import { isPictureMessage } from './tool-pictures.js';

export const SUMMARY_PROMPT =
  'You summarize the work of a coding agent, so that it can go on after its older messages are removed. '
  + 'The messages that follow are that work: what the person asked, what the agent said, the tools it used and what came back. '
  + 'Do not continue the work and do not answer the messages. Wait for the last message: it says what to write.';
// The request itself comes last. Without it the model went on with the work
// instead of summarizing it, and three hours became a "summary" of two sentences.
export const SUMMARY_REQUEST = [
  'The messages above are now removed to save memory. Write the summary that takes their place.',
  'Whoever goes on with the work knows only this summary, so write down everything needed to go on without doing anything twice:',
  '1. The goal: what the person asked for, with their exact wishes and limits.',
  '2. What is done: every file created or changed, with its path, and what it does now.',
  '3. What was found out: facts, formats, names, numbers and commands that work. Copy paths, names and values exactly.',
  '4. What was tried and did not work, and why, so it is not tried again.',
  '5. What is being done right now, and the next steps.',
  'Write plain text with these five parts, at most 1,200 words. Do not call a tool.',
].join('\n');
export const LOST_TEXT = 'The older part of this conversation was removed to save memory, and no summary of it could be made. '
  + 'Look at the files and at your notes to see what is already done before you go on.';
// In a summary request a long tool result keeps this much of its start and end.
const RESULT_HEAD = 1200;
const RESULT_TAIL = 400;

// Where the part that stays word for word begins: as many of the newest
// messages as fit in `tokens`, at least KEEP, and never between a call and its
// results.
export function splitPoint(messages, tokens, estimate) {
  let split = Math.max(0, messages.length - KEEP);
  while (split > 0 && estimate(messages.slice(split - 1), false) <= tokens) split--;
  while (split > 0 && messages[split].role === 'tool') split--;
  return split;
}

// The end of the next part of a long history: as far as one request can hold,
// at least two messages on, and never between a call and its results.
export function partEnd(messages, split, previous, fits) {
  const from = previous ? previous.coveredCount : 0;
  if (fits(summaryRequest(messages, split, previous))) return split;
  let low = from + 2;
  let high = split;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(summaryRequest(messages, middle, previous))) low = middle;
    else high = middle - 1;
  }
  while (low < split && messages[low].role === 'tool') low++;
  return Math.min(low, split);
}

// The request for a summary of messages[0..split]. With an earlier summary only
// what came after it is sent, next to that summary and what the person wrote.
export function summaryRequest(messages, split, previous) {
  const from = previous && previous.coveredCount <= split ? previous.coveredCount : 0;
  const older = from > 0
    ? [...messages.slice(0, from).filter(isPerson), { role: 'user', content: `[Summary of the work before this]\n${previous.text}` }, ...messages.slice(from, split)]
    : messages.slice(0, split);
  const plain = older.filter((m) => !isPictureMessage(m)).map((m) => {
    if (m.role === 'assistant') return withoutReasoning(m);
    if (m.role === 'user' && Array.isArray(m.content)) {
      return { ...m, content: m.content.map((p) => (p && p.type === 'text' ? p.text : '[a picture]')).join('\n') };
    }
    if (m.role !== 'tool' || typeof m.content !== 'string' || m.content.length <= RESULT_HEAD + RESULT_TAIL + 100) return m;
    const cut = m.content.length - RESULT_HEAD - RESULT_TAIL;
    return { ...m, content: `${m.content.slice(0, RESULT_HEAD)}\n[... ${cut} characters left out ...]\n${m.content.slice(-RESULT_TAIL)}` };
  });
  return [{ role: 'system', content: SUMMARY_PROMPT }, ...closeOpenCalls(plain), { role: 'user', content: SUMMARY_REQUEST }];
}
