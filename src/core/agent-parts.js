// agent-parts.js — small helpers of the agent loop (agent.js), without state.

export function completeJson(args) {
  try {
    JSON.parse(args);
    return true;
  } catch {
    return false;
  }
}

export function callKey(name, args) {
  let text;
  try {
    text = typeof args === 'string' ? args : JSON.stringify(args);
  } catch {
    text = String(args);
  }
  return `${name}\u0000${text}`;
}

// A stopped stream can leave tool calls without results; keep the text but
// drop the calls so the history stays valid.
export function keepPartial(message) {
  if (!message) return null;
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    return { ...message, tool_calls: undefined };
  }
  return message;
}
