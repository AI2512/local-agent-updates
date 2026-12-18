// saved-items.js — the saved messages of a task as items of the conversation
// (conversation.js), in their order. A tool call gets the result that follows it.

import { parseArgs } from './tool-label.js';
import { isPersonMessage, messageParts } from './message-parts.js';

export function savedItems(messages, nextId) {
  const items = [];
  const tools = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'user') {
      if (!isPersonMessage(message)) continue; // the app's own words to the model
      const { text, images } = messageParts(message.content);
      items.push({ id: nextId('user'), kind: 'user', text, images });
    } else if (message.role === 'assistant') {
      items.push({
        id: nextId('agent'),
        kind: 'agent',
        text: typeof message.content === 'string' ? message.content : '',
        thinking: typeof message.reasoning_content === 'string' ? message.reasoning_content : '',
        thinkingStartedAt: null,
        thinkingEndedAt: null,
        thinkingDone: true,
        streaming: false,
        rev: 0,
      });
      for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
        const fn = call && call.function;
        const item = {
          id: `tool-${call && call.id}`,
          kind: 'tool',
          callId: call && call.id,
          name: fn && fn.name,
          args: parseArgs(fn && fn.arguments),
          status: 'done',
          output: '',
          rev: 0,
        };
        items.push(item);
        tools.set(item.callId, item);
      }
    } else if (message.role === 'tool') {
      const item = tools.get(message.tool_call_id);
      if (item) {
        item.output = typeof message.content === 'string' ? message.content : '';
        item.rev++;
      }
    }
  }
  return items;
}
