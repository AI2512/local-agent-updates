// rewind.js — going back in a task: the chat ends before one message of the
// person, as if it had never been sent. Pure functions; task-actions.js stops the
// run, undoes the files and saves the result.

import { isPersonMessage, messageParts } from '../ui/message-parts.js';

// Where the person's message number n (from 0) is in the saved messages, or -1.
export function personIndex(messages, n) {
  let count = -1;
  return messages.findIndex((m) => isPersonMessage(m) && ++count === n);
}

// The ids of the tool calls from this place on: the changes they made go back.
export function callsFrom(messages, index) {
  const ids = new Set();
  for (const m of messages.slice(index)) {
    for (const call of (m && Array.isArray(m.tool_calls) ? m.tool_calls : [])) if (call && call.id) ids.add(call.id);
  }
  return ids;
}

// The notes he had saved by then: the last save_notes in what stays.
function notesIn(messages) {
  let notes = null;
  for (const m of messages) {
    for (const call of (m && Array.isArray(m.tool_calls) ? m.tool_calls : [])) {
      if (!call || !call.function || call.function.name !== 'save_notes') continue;
      try {
        const { text } = JSON.parse(call.function.arguments);
        if (typeof text === 'string') notes = text;
      } catch {
        // A broken call saved nothing.
      }
    }
  }
  return notes;
}

// The task's data as it was before the message at index. A summary that covers
// more than what stays goes; a smaller one still counts.
export function rewound(data, index) {
  const messages = data.messages.slice(0, index);
  const context = data.context && typeof data.context === 'object' ? { ...data.context } : null;
  if (context && context.summary && !(Number(context.summary.coveredCount) <= index)) context.summary = null;
  return { ...data, messages, notes: notesIn(messages), images: [], ...(context ? { context } : {}), status: index === 0 ? 'active' : 'stopped' };
}

export const textAndImages = (message) => messageParts(message.content);
