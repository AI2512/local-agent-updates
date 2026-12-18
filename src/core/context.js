// context.js — keeps the conversation within the model's memory.
//
// createContext({ model, limit, reserve, saved, fixedText }) returns fit(
// messages, { signal }), recordUsage(sentMessages, usage) and toJSON().
// fit() returns the copy of the conversation to send: at most limit - reserve
// tokens by the corrected estimate, whatever it takes. It also returns the
// limit, so the window can show "Memory 34%" against the server's real size.
//
// When a summary replaces the older part, the saved notes (the text the agent
// stored with save_notes, passed as fit's `notes`) end the summary message, so
// they survive the shortening; without notes the summary reminds the model to
// keep them.
//
// fixedText is the system prompt and the tool definitions as text. They go
// with every request and are part of prompt_tokens, but not of messages, so
// they are counted in every estimate, in used and in the correction.
//
// The estimate starts at one token per three characters and is corrected with
// the real prompt_tokens after each reply. It counts what is sent: the thinking
// of earlier turns is not. When what would be sent passes 70% of the limit:
//   1. tool results older than the last 6 tool results are replaced by their
//      first line (cut to 200 characters) and a note to run the tool again, and
//      the thinking before them goes;
//   2. if that is not enough, the model summarizes the older part. All of the
//      person's messages, the current plan and the newest messages (about a
//      fifth of the memory, at least 6) stay word for word. A new summary is
//      made from the one before it and what came after;
//   3. if both steps are not enough, the largest of the remaining tool results
//      is cut too, with a note saying how much was cut.
//
// Each step keeps the place it reached until the budget is passed again. The
// server reuses what it has read only up to the first change, so a shortening
// that moves at every step, or switches between two forms, makes the model read
// the whole conversation again before each reply: minutes every time. When a
// summary cannot be made, the older part goes with a message that says so, and
// that place is kept the same way; it is not tried again at every step.
//
// A tool call is never separated from its result. fit() only shortens the copy
// that is sent; the saved history keeps everything. toJSON() is saved with the
// task and passed back as `saved`.
//
// The summary request itself must fit too. A history that is too long for one
// request is summarized in parts, each with the summary of the parts before it.
// What is still too long is cut: assistant text and long tool-call arguments,
// then tool results, and the oldest pairs as a last resort. A summary saved by a
// version that did not ask for one properly (no `v`) is made again from the
// saved history. The helpers live in context-fit.js and summary.js.

import {
  CHARS_PER_TOKEN, SHORTEN_AT,
  contentLength, step1, cutPoint, shortenThrough, stripOldReasoning,
  buildSummarized, truncateLargest, shrinkToFit, dropOldestPairs,
} from './context-fit.js';
import { LOST_TEXT, partEnd, splitPoint, summaryRequest } from './summary.js';

// The share of the limit the newest messages may keep next to a summary.
const TAIL_SHARE = 0.2;
// Step 1 must bring the conversation down to this share of the limit. When it
// only just fits, it would have to move again a few steps later, and each move
// makes the model read tens of thousands of tokens: then a summary is cheaper.
const LOW_SHARE = 0.65;
// The form of a saved summary. Version 1 (before 2026-12-16) had none.
const SUMMARY_VERSION = 2;
// A long history is summarized in at most this many parts, with a memory of at
// least this size; a smaller one gets one request.
const MAX_PARTS = 10;
const PARTS_FROM = 32768;
// Once shortened, the conversation is sent whole again only well below the start.
const BACK_SHARE = 0.85;

export function createContext({ model, limit = 65536, reserve = 8192, saved = null, fixedText = '', onEvent } = {}) {
  if (typeof model !== 'object' || model === null || typeof model.chat !== 'function') {
    throw new Error('createContext needs a model with chat().');
  }
  const budget = limit - reserve;
  const shortenAt = Math.floor(limit * SHORTEN_AT);
  const fixedChars = typeof fixedText === 'string' ? fixedText.length : 0;
  let ratio = 1;
  // { text, coveredCount }: the older part as text and how many messages it
  // covers. lost: the newest part of that could not be summarized; the text then
  // ends with LOST_TEXT.
  let summary = null;
  // The server's real prompt_tokens for the last request that sent the whole
  // conversation. A ratio saved with a task can be far too small, and then the
  // estimate never passes the limit; the real count is the backup.
  let lastReal = null;
  // How far step 1 has reached, as a tool call id: one for the whole
  // conversation and one for the conversation that starts with the summary.
  const reached = { whole: null, summarized: null };

  if (saved && typeof saved === 'object') {
    if (typeof saved.ratio === 'number' && Number.isFinite(saved.ratio) && saved.ratio > 0) ratio = saved.ratio;
    if (saved.summary && typeof saved.summary.text === 'string' && saved.summary.text !== '' && saved.summary.v === SUMMARY_VERSION) {
      summary = { text: saved.summary.text, coveredCount: Number(saved.summary.coveredCount) || 0 };
      if (saved.summary.lost === true) summary.lost = true;
    }
  }

  function estimate(messages, withFixed = true) {
    let chars = withFixed ? fixedChars : 0;
    for (const m of messages) chars += contentLength(m);
    return Math.ceil((chars / CHARS_PER_TOKEN) * ratio);
  }

  function emit(event) {
    if (typeof onEvent === 'function') onEvent(event);
  }

  // Step 1 at the place it reached before, while that fits; otherwise it moves
  // on to the last 6 results. Null when that does not make enough room.
  function stepOne(messages, kind) {
    const held = shortenThrough(messages, reached[kind]);
    if (held !== null && estimate(held) <= budget) return held;
    const moved = step1(messages);
    if (estimate(moved) > limit * LOW_SHARE) return null;
    reached[kind] = cutPoint(messages);
    return moved;
  }

  function recordUsage(sentMessages, usage) {
    if (!usage || typeof usage !== 'object') return;
    const prompt = usage.prompt_tokens;
    if (typeof prompt !== 'number' || !Number.isFinite(prompt) || prompt <= 0) return;
    let chars = fixedChars;
    for (const m of sentMessages) chars += contentLength(m);
    const est = chars / CHARS_PER_TOKEN;
    if (est <= 0) return;
    ratio = prompt / est;
    lastReal = prompt;
  }

  // The text of a new summary of all[0..split], or null.
  async function requestSummary(all, split, signal) {
    emit({ type: 'activity', phase: 'shortening' });
    let previous = summary !== null && !summary.lost ? summary : null;
    for (let part = 1; limit >= PARTS_FROM && part < MAX_PARTS; part++) {
      const end = partEnd(all, split, previous, (request) => estimate(request) <= budget);
      if (end >= split) break;
      const text = await summarizePart(all, end, previous, signal);
      if (text === null) return null;
      previous = { text, coveredCount: end };
    }
    return summarizePart(all, split, previous, signal);
  }

  async function summarizePart(all, split, previous, signal) {
    const request = summaryRequest(all, split, previous);
    // The first and the last message say what to do; only the work between
    // them may be cut.
    const ends = [request[0], request[request.length - 1]];
    const room = budget - estimate(ends, false);
    let work = request.slice(1, -1);
    if (estimate(work) > room) work = shrinkToFit(work, room, estimate);
    if (estimate(work) > room) work = dropOldestPairs(work, room, estimate);
    if (estimate(work) > room) work = truncateLargest(work, room, estimate);
    const result = await model.chat({
      messages: [ends[0], ...work, ends[1]],
      signal,
      effort: 'low', // a summary needs care, not minutes of thinking
      onActivity: (info) => {
        if (info.phase === 'reading') emit({ type: 'activity', phase: 'shortening', done: info.done, total: info.total });
      },
    });
    // The summary request does not send the system prompt and the tool
    // definitions, so its usage must not correct the ratio: the estimate
    // counts those characters in every request.
    if (!result || !result.ok) return null;
    const text = result.message && typeof result.message.content === 'string' ? result.message.content.trim() : '';
    return text === '' ? null : text;
  }

  // The conversation with the summary in front, shortened by step 1 if needed;
  // null when that is still over the budget.
  function summarized(all, notes) {
    const out = buildSummarized(all, summary.coveredCount, summary.text, notes);
    // Once step 1 has shortened it, the longer form comes back only well below the
    // budget: the estimate moves a little after every reply, and a form that fits
    // by a hair would be sent once in between and read from the start.
    if (estimate(out) <= budget * (reached.summarized !== null ? BACK_SHARE : 1)) return { messages: out, step: 2 };
    const shorter = stepOne(out, 'summarized');
    return shorter !== null ? { messages: shorter, step: 2 } : null;
  }

  function done({ messages, step }) {
    emit({ type: 'context-shortened', step });
    return { messages, used: estimate(messages), shortened: true };
  }

  async function fitInner(messages, { signal, notes } = {}) {
    const all = stripOldReasoning(Array.isArray(messages) ? messages : []);
    const used = estimate(all);
    const hasSummary = summary !== null && summary.coveredCount > 0 && summary.coveredCount <= all.length;
    const wholeUpTo = hasSummary || reached.whole !== null ? shortenAt * BACK_SHARE : shortenAt;
    // The server's real count is the backup for a bad saved ratio: when it
    // passes the limit, the conversation is shortened whatever the estimate
    // says.
    if (used <= wholeUpTo && (lastReal === null || lastReal <= shortenAt)) {
      return { messages: all, used, shortened: false };
    }

    if (hasSummary) {
      const kept = summarized(all, notes);
      if (kept !== null) return done(kept);
    } else {
      const whole = stepOne(all, 'whole');
      if (whole !== null) return done({ messages: whole, step: 1 });
    }

    // Step 2: a summary of the older part; a new one is only asked for when the
    // budget is passed again with the one before.
    const split = splitPoint(all, Math.floor(limit * TAIL_SHARE), estimate);
    if (split > 0) {
      const text = await requestSummary(all, split, signal);
      const stopped = Boolean(signal && signal.aborted);
      if (text !== null) summary = { text, coveredCount: split };
      else if (!stopped) {
        const before = hasSummary && !summary.lost ? `${summary.text}\n\n` : '';
        summary = { text: `${before}${LOST_TEXT}`, coveredCount: split, lost: true };
      }
      if (text !== null || !stopped) {
        reached.summarized = null;
        const fresh = summarized(all, notes);
        if (fresh !== null) return done(fresh);
      }
    }

    // Step 3: both steps are not enough; cut the largest tool results.
    const base = summary !== null && summary.coveredCount > 0 && summary.coveredCount <= all.length
      ? buildSummarized(all, summary.coveredCount, summary.text, notes) : all;
    let out = truncateLargest(step1(base), budget, estimate);
    if (estimate(out) > budget) out = dropOldestPairs(out, budget, estimate);
    return done({ messages: out, step: 3 });
  }

  // fit() is fitInner plus the limit, so the window can show "Memory 34%"
  // against the server's real context size.
  async function fit(messages, options) {
    const result = await fitInner(messages, options);
    return { ...result, limit };
  }

  return {
    fit,
    recordUsage,
    toJSON() {
      return { ratio, summary: summary ? { ...summary, v: SUMMARY_VERSION } : null };
    },
  };
}
