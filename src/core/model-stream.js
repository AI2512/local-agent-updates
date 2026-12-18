// model-stream.js — the push-based stream parser of the model server.
//
// createStreamParser(onEvent) accepts any slice of the byte stream — whole
// lines, one byte, or a line cut in the middle — through push(bytes), and
// end() finishes it. It emits "thinking", "text", "tool_call" (one per
// finished call, in order), "usage", "error" and "done" (the finish reason).
// Tool calls arrive in pieces and are joined by index, in the order the
// indexes first appear; a finished call keeps the API shape
// { id, type: "function", function: { name, arguments } }.
//
// onActivity, when given, hears what the model is doing while nothing can be
// shown yet: { phase: "reading", done, total, cached } while the server reads
// the conversation, and { phase: "writing", name, path, chars, pieces } while a
// tool call is being written. Both come at most 4 times a second.

const ACTIVITY_MS = 250;

// The path of a tool call whose arguments are still arriving, or null.
export function partialPath(args) {
  const m = /^\s*\{[\s\S]{0,400}?"path"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(String(args).slice(0, 1000));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

// Passes activity on at most every 250 ms; the first of a kind always goes through.
export function throttleActivity(onActivity, now = Date.now) {
  let lastAt = 0;
  let lastKey = '';
  return (info) => {
    if (typeof onActivity !== 'function') return;
    const key = `${info.phase} ${info.name || ''}`;
    const at = now();
    if (key === lastKey && at - lastAt < ACTIVITY_MS) return;
    lastKey = key;
    lastAt = at;
    onActivity(info);
  };
}

export function createStreamParser(onEvent, onActivity) {
  const emit = typeof onEvent === 'function' ? onEvent : () => {};
  const active = throttleActivity(onActivity);
  let pieces = 0;
  const decoder = new TextDecoder('utf8');
  let buffer = '';
  let finishReason = null;
  let usage = null;
  // Tool calls arrive in pieces: joined by index, in the order the indexes
  // first appear. The finished call keeps the API shape.
  const calls = new Map();

  function handleLine(line) {
    if (line === '') return;
    if (line.startsWith(':')) return; // SSE comment
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).replace(/^ /, '');
    if (payload === '') return;
    if (payload === '[DONE]') {
      emit('done', finishReason);
      return;
    }
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return; // a line the server mangled; the rest of the stream still counts
    }
    if (chunk && typeof chunk === 'object') {
      if (chunk.usage && typeof chunk.usage === 'object') {
        usage = chunk.usage;
        emit('usage', usage);
      }
      const read = chunk.prompt_progress;
      if (read && typeof read === 'object' && read.total > 0) {
        active({ phase: 'reading', done: read.processed || 0, total: read.total, cached: read.cache || 0 });
      }
      if (chunk.error !== undefined && chunk.error !== null) {
        emit('error', chunk.error);
      }
      const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
      for (const choice of choices) {
        if (!choice || typeof choice !== 'object') continue;
        if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
        const delta = choice.delta;
        if (!delta || typeof delta !== 'object') continue;
        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content !== '') {
          emit('thinking', delta.reasoning_content);
        }
        if (typeof delta.content === 'string' && delta.content !== '') {
          emit('text', delta.content);
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const piece of delta.tool_calls) {
            if (!piece || typeof piece !== 'object') continue;
            const index = typeof piece.index === 'number' ? piece.index : calls.size;
            let call = calls.get(index);
            if (!call) {
              call = { id: '', type: 'function', function: { name: '', arguments: '' } };
              calls.set(index, call);
            }
            if (typeof piece.id === 'string') call.id = piece.id;
            if (typeof piece.type === 'string') call.type = piece.type;
            const fn = piece.function;
            if (fn && typeof fn === 'object') {
              if (typeof fn.name === 'string') call.function.name += fn.name;
              if (typeof fn.arguments === 'string') call.function.arguments += fn.arguments;
            }
            pieces += 1;
            active({
              phase: 'writing', name: call.function.name, path: partialPath(call.function.arguments),
              chars: call.function.arguments.length, pieces,
            });
          }
        }
      }
    }
  }

  function flush() {
    // Lines are split on \n; a trailing \r is the end of a CRLF line.
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) handleLine(line.endsWith('\r') ? line.slice(0, -1) : line);
  }

  return {
    push(bytes) {
      buffer += decoder.decode(bytes, { stream: true });
      flush();
    },
    end() {
      buffer += decoder.decode();
      flush();
      if (buffer !== '') {
        handleLine(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer);
        buffer = '';
      }
      for (const call of calls.values()) emit('tool_call', call);
    },
  };
}