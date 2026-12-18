// agent.js — the agent loop.
//
// createAgent returns send(messages, userText, { signal }) and
// resume(messages, { signal }). Both ask the model, run its tool calls in
// order, add the results and repeat until the model answers without a tool
// call. They return { messages, reason, detail } with reason "done",
// "stopped", "error" or "limit".
//
// messages holds the full conversation without the system prompt; only the
// copy from context.fit is sent. The sent copy drops reasoning_content from
// assistant messages before the latest user message; the saved history keeps
// everything. resume continues after "limit" or a lost connection, and the
// step count starts again.
//
// A reply with neither text nor a tool call means the model stopped inside its
// thinking: the agent asks it to continue, with the last 4,000 characters of
// that thinking, at most 3 times in a row. That request goes only to the
// model — it is not saved in the history.
//
// If the same call with the same arguments fails 3 times in a row, the model
// is told to try something else; after 5, the loop ends with "error". A reply
// that loops is cut off and dropped (loop-guard.js), and a third in a row ends
// with "error". After 60 steps it ends with "limit", unless noStepLimit() says
// the run has none ("Run commands without asking" is on). After Stop, every
// tool call in the history still has a result, so the conversation can continue.
//
// Three habits are built in:
//   - save_notes: the agent keeps the notes the model saves and passes them
//     to context.fit, so they end the summary when the conversation is
//     shortened; onNotes persists them with the task.
//   - A push to act: in a folder with edit access, after 10 steps in a row
//     that used only list_files, search_text and read_file, the next request
//     carries a message for the model only, at most once until a step uses
//     another tool.
//   - A review before finishing: in a folder with edit access, when the model
//     gives its final answer and this run saved at least one change, the agent
//     asks for one review pass first (once per run). Simple work that is done he
//     may finish without it. The review message stays in the conversation like
//     any other message. review is true, false, or a function that says which.
//
// What the person writes while the agent works (inbox) joins the conversation
// before the next request, and a message that comes during the last answer keeps
// the run going.
//
// A message with pictures can fail when the server cannot read images: the
// pictures leave the history, so the next plain message works.

import { addToolPictures, stripImages } from './tool-pictures.js';
import { closeOpenCalls, stripOldReasoning } from './context-fit.js';
import { createThinking, needsThought } from './thinking.js';
import { callKey, completeJson, keepPartial } from './agent-parts.js';
import {
  LOOP_TEXT, CUT_TEXT, CUT_CALL_TEXT, STOPPED_TEXT, PUSH_TEXT, REVIEW_TEXT,
  VISION_TEXT,
} from './agent-texts.js';

const MAX_STEPS = 60;
const MAX_ASKS = 3;
const MAX_LOOPS = 2;
const MAX_FAILS = 5;
const WARN_AT = 3;
const READ_TOOLS = ['list_files', 'find_files', 'search_text', 'read_file'];
const READ_PUSH_AT = 10;

export function createAgent({
  taskId, model, runTool, systemPrompt, tools, context, onEvent,
  access = 'edit', effort = 'xhigh', notes = null, onNotes = null,
  getSavedChanges = null, review = true, onResult = null, noStepLimit = null,
  inbox = null, // { take(), waiting() }: what the person writes while the agent works (inbox.js)
}) {
  function emit(event) {
    if (typeof onEvent === 'function') onEvent({ taskId, ...event });
  }

  async function loop(history, signal) {
    let steps = 0;
    let emptyReplies = 0;
    let loops = 0;
    let nudge = null;
    let pushNudge = null;
    let readStreak = 0;
    let pushed = false;
    let reviewDone = false;
    let deciding = false; // whether a review is needed: the long thinking comes only with it
    let currentNotes = typeof notes === 'string' && notes !== '' ? notes : null;
    const failCounts = new Map();
    const thinking = createThinking();

    while (true) {
      if (signal && signal.aborted) {
        return { messages: history, reason: 'stopped', detail: STOPPED_TEXT };
      }
      if (steps >= MAX_STEPS && !(typeof noStepLimit === 'function' && noStepLimit())) {
        return { messages: history, reason: 'limit', detail: `The agent used ${MAX_STEPS} steps. Choose continue to let it keep going.` };
      }

      // What the person wrote meanwhile comes before the next request.
      const told = inbox ? inbox.take() : [];
      for (const content of told) history.push({ role: 'user', content });
      if (told.length > 0) {
        thinking.deeper();
        nudge = null;
        pushNudge = null;
        emptyReplies = 0;
      }

      const fit = await context.fit(history, { signal, notes: currentNotes });
      emit({ type: 'context', used: fit.used, shortened: fit.shortened, limit: fit.limit });
      const sentBase = stripOldReasoning(fit.messages);
      let sent = sentBase;
      if (nudge) sent = [...sentBase, nudge];
      else if (pushNudge) {
        sent = [...sentBase, pushNudge];
        pushNudge = null;
      }

      const think = thinking.next(typeof effort === 'function' ? effort() : effort);
      const result = await model.chat({
        messages: [{ role: 'system', content: systemPrompt }, ...sent],
        tools,
        effort: think.effort, thinkingLimit: think.limit,
        signal,
        onThinking: (piece) => emit({ type: 'thinking', text: piece }),
        onText: (piece) => emit({ type: 'text', text: piece }),
        onActivity: (info) => emit({ type: 'activity', ...info }),
      });
      context.recordUsage(sent, result.usage);

      // A reply that went into a loop (loop-guard.js) is dropped, not kept: the
      // model is told to make the call now. Three loops in a row end the task.
      if (!result.ok && result.looped === true && !(signal && signal.aborted)) {
        emit({ type: 'turn-end' });
        emit({ type: 'loop' });
        loops++;
        if (loops > MAX_LOOPS) {
          return { messages: history, reason: 'error', detail: 'Qwen4 went into a loop 3 times in a row, repeating the same short lines, so the task was stopped. Choose Try again.' };
        }
        nudge = { role: 'user', content: LOOP_TEXT };
        continue;
      }
      if (!result.ok) {
        const partial = keepPartial(result.message);
        if (partial) history.push(partial);
        if (result.stopped || (signal && signal.aborted)) {
          return { messages: history, reason: 'stopped', detail: result.reason || STOPPED_TEXT };
        }
        // The server cannot read images: the person hears that, not the raw
        // server error, and the pictures leave the history so the next plain
        // message works.
        if (result.imageProblem === true) stripImages(history);
        const detail = result.imageProblem === true ? VISION_TEXT : result.reason;
        return { messages: history, reason: 'error', detail };
      }

      const message = result.message;
      history.push(message);
      nudge = null;
      loops = 0;
      emit({ type: 'turn-end', tokens: result.usage && result.usage.completion_tokens });
      steps++;

      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      const cutOff = result.finishReason === 'length';
      if (cutOff) thinking.deeper();
      if (calls.length === 0) {
        const text = typeof message.content === 'string' ? message.content : '';
        // Half an answer is not the end of the task.
        if (text.trim() !== '' && cutOff && emptyReplies < MAX_ASKS) {
          emptyReplies++;
          history.push({ role: 'user', content: CUT_TEXT });
          continue;
        }
        if (text.trim() !== '') {
          // A message that came during the last answer: the task is not done yet.
          if (inbox && inbox.waiting() > 0) continue;
          // A saved change deserves one review pass before the answer stands.
          // The review message stays in the conversation like any other
          // message, so the model does not forget the review halfway through.
          if (access === 'edit' && (typeof review === 'function' ? review() : review) !== false && !reviewDone
            && typeof getSavedChanges === 'function' && getSavedChanges() > 0) {
            reviewDone = true;
            deciding = true;
            emit({ type: 'review' });
            history.push({ role: 'user', content: REVIEW_TEXT });
            continue;
          }
          return { messages: history, reason: 'done', detail: text };
        }
        emptyReplies++;
        if (emptyReplies > MAX_ASKS) {
          return { messages: history, reason: 'error', detail: 'The model stopped inside its thinking 3 times in a row without answering.' };
        }
        const tail = typeof message.reasoning_content === 'string' ? message.reasoning_content.slice(-4000) : '';
        nudge = {
          role: 'user',
          content: 'Your last reply had no text and no tool call — you stopped inside your thinking. Continue the task now.'
            + (tail === '' ? '' : `\n\nThe end of your thinking was:\n${tail}`),
        };
        continue;
      }
      emptyReplies = 0;
      if (deciding) thinking.deeper(2);
      deciding = false;

      // The push to act: ten steps in a row that only read, in a folder with
      // edit access, earn one nudge — until a step uses another tool.
      const stepNames = calls.map((c) => c && c.function && c.function.name);
      if (stepNames.every((n) => READ_TOOLS.includes(n))) {
        readStreak++;
        if (access === 'edit' && readStreak >= READ_PUSH_AT && !pushed) {
          pushed = true;
          pushNudge = { role: 'user', content: PUSH_TEXT };
        }
      } else {
        readStreak = 0;
        pushed = false;
        pushNudge = null;
      }

      // Calls that never ran still get a result, so the history stays valid.
      function fillRest(from) {
        for (let j = from; j < calls.length; j++) {
          history.push({ role: 'tool', tool_call_id: calls[j] && calls[j].id, content: STOPPED_TEXT });
        }
      }

      // Pictures the step's tools returned (web and computer screenshots) follow
      // the results in one user message (tool-pictures.js).
      const stepPictures = [];
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        const callId = call && call.id;
        const fn = call && call.function;
        const name = fn && fn.name;
        const args = fn ? fn.arguments : undefined;
        const key = callKey(name, args);

        if (signal && signal.aborted) {
          history.push({ role: 'tool', tool_call_id: callId, content: STOPPED_TEXT });
          fillRest(i + 1);
          return { messages: history, reason: 'stopped', detail: STOPPED_TEXT };
        }

        let outcome;
        if (cutOff && i === calls.length - 1 && !completeJson(args)) {
          outcome = { text: CUT_CALL_TEXT, failed: true };
        } else if (typeof name !== 'string' || name === '') {
          outcome = { text: 'The tool call has no name. Send the name of the tool to call.', failed: true };
        } else {
          try {
            outcome = await runTool({ callId, name, args, signal });
          } catch (err) {
            outcome = { text: `The tool ${name} failed unexpectedly: ${err && err.message ? err.message : err}`, failed: true };
          }
        }

        // The notes the model saved end the summary when the conversation is
        // shortened; onNotes persists them with the task.
        if (name === 'save_notes' && !outcome.failed) {
          let saved = null;
          try {
            const parsed = typeof args === 'string' ? JSON.parse(args) : args;
            if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') saved = parsed.text;
          } catch {
            // The tool runner already refused the bad arguments.
          }
          if (saved !== null) {
            currentNotes = saved;
            if (typeof onNotes === 'function') onNotes(saved);
          }
        }

        if (needsThought(outcome)) thinking.deeper();
        // Only failures that come one after another count: a success ends the
        // streak, so an edit that failed twice, a search that checked it and
        // then the same edit again is not "the same call failing in a row".
        if (outcome.failed) {
          failCounts.set(key, (failCounts.get(key) || 0) + 1);
        } else {
          failCounts.clear();
        }
        const fails = failCounts.get(key) || 0;

        let text = outcome.text;
        if (outcome.failed && fails >= MAX_FAILS) {
          text += `\n\nThis is the same call with the same arguments that has failed ${fails} times in a row.`;
          history.push({ role: 'tool', tool_call_id: callId, content: text });
          fillRest(i + 1);
          return { messages: history, reason: 'error', detail: `The tool ${name} failed ${MAX_FAILS} times in a row with the same arguments.` };
        }
        if (outcome.failed && fails >= WARN_AT) {
          text += `\n\nThis is the same call with the same arguments that has failed ${fails} times in a row. Try something else: a different tool, different arguments or a different approach.`;
        }

        history.push({ role: 'tool', tool_call_id: callId, content: text });
        if (outcome && Array.isArray(outcome.images)) stepPictures.push(...outcome.images);
        // The result is in the history now: whoever saves the task (the window
        // wiring) can persist it here, so a crash never leaves a call without
        // its answer.
        if (typeof onResult === 'function') {
          try {
            await onResult(history);
          } catch {
            // A failed save is reported by the run itself.
          }
        }

        if (signal && signal.aborted) {
          fillRest(i + 1);
          return { messages: history, reason: 'stopped', detail: STOPPED_TEXT };
        }
      }
      addToolPictures(history, stepPictures);
    }
  }

  async function send(messages, userText, { signal } = {}) {
    const history = closeOpenCalls(Array.isArray(messages) ? messages : []);
    if (typeof userText === 'string' && userText !== '') {
      history.push({ role: 'user', content: userText });
    } else if (Array.isArray(userText) && userText.length > 0) {
      // Content parts: the text next to the images the person attached.
      history.push({ role: 'user', content: userText });
    }
    return loop(history, signal);
  }

  async function resume(messages, { signal } = {}) {
    const history = closeOpenCalls(Array.isArray(messages) ? messages : []);
    return loop(history, signal);
  }

  return { send, resume };
}