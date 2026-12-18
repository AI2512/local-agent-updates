// model.js — talks to the model server.
//
// createModel({ baseUrl, fetch }) gives health() and chat(). health() waits at
// most 3 seconds for /health, so a server that accepts the connection but never
// answers is "offline". chat() posts the conversation to /v1/chat/completions
// with stream: true, reads the body with a TextDecoder that has the stream
// option (so a character split across two network chunks is still right), feeds
// every line to createStreamParser and joins the pieces into one assistant
// message. Tool calls in the returned message have the API shape
// { id, type: "function", function: { name, arguments } }.
//
// Before sending, messages are copied and any tool call whose arguments are not
// a JSON object (cut off, empty, a list) has its arguments replaced by "{}",
// because the real server answers HTTP 500 on those and the broken call would
// stay in the history forever. The messages passed in are not changed.
//
// createStreamParser(onEvent) is push-based: push(bytes) accepts any slice of
// the byte stream — whole lines, one byte, or a line cut in the middle — and
// end() finishes it. It emits "thinking", "text", "tool_call" (one per finished
// call, in order), "usage", "error" and "done" (the finish reason).
//
// Expected failures come back as { ok: false, reason, stopped }. A reply is
// complete only with a finish_reason: a stream that ends early, a read that
// fails mid-stream or an error inside the stream is a failure that keeps the
// text received so far. Stopping closes the connection, which stops the model;
// the text received so far is kept and returned with stopped: true.
//
// The push-based stream parser lives in model-stream.js and is re-exported
// here, because the tests and the window import it from this module.

import { createStreamParser } from './model-stream.js';
import { createLoopGuard } from './loop-guard.js';

const MODEL_NAME = 'qwen4';
const HEALTH_TIMEOUT_MS = 3000;
// One reply, thinking included, is at most this many tokens, so a reply that
// runs away can never fill the model's memory.
const MAX_REPLY_TOKENS = 32768;
const DEFAULT_LIMIT = 65536;
const MIN_LIMIT = 8192;
const MAX_LIMIT = 262144;
// A server error that mentions any of these means the server cannot read
// pictures: it was started without the vision file.
const IMAGE_PROBLEM = /image|mmproj|multimodal/i;

export { createStreamParser };

// ---------------------------------------------------------------- model

function joinUrl(baseUrl, suffix) {
  return `${String(baseUrl).replace(/\/+$/, '')}${suffix}`;
}

// A sentence for the person, never the raw error text ("fetch failed" and
// friends are for the logs, not for the card).
function reasonFromError(err) {
  if (err && err.name === 'AbortError') return 'The connection to the model was closed.';
  return "Qwen4 isn't running, or the connection to it was lost.";
}

function streamErrorReason(err) {
  let detail = '';
  if (typeof err === 'string') detail = err;
  else if (err && typeof err === 'object' && typeof err.message === 'string') detail = err.message;
  detail = detail.trim();
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`;
  return detail
    ? `The model server reported an error: ${detail}`
    : 'The model server reported an error.';
}

// The server answers HTTP 500 when any tool call in the history has arguments
// that are not a JSON object, and the broken call stays in the history, so the
// conversation could never continue. Send a copy with such arguments replaced
// by "{}"; good arguments go exactly as they are and the caller's messages are
// not changed.
function sanitizeToolCallArguments(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message) => {
    if (!message || typeof message !== 'object' || !Array.isArray(message.tool_calls)) return message;
    let changed = false;
    const toolCalls = message.tool_calls.map((call) => {
      if (!call || typeof call !== 'object' || !call.function || typeof call.function !== 'object') return call;
      const args = call.function.arguments;
      if (typeof args === 'string') {
        try {
          const parsed = JSON.parse(args);
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return call;
        } catch {
          // cut off or otherwise not valid JSON
        }
      } else {
        return { ...call, function: { ...call.function, arguments: '{}' } };
      }
      changed = true;
      return { ...call, function: { ...call.function, arguments: '{}' } };
    });
    return changed ? { ...message, tool_calls: toolCalls } : message;
  });
}

export function createModel({ baseUrl, fetch }) {
  const chatUrl = joinUrl(baseUrl, '/v1/chat/completions');
  const healthUrl = joinUrl(baseUrl, '/health');
  const propsUrl = joinUrl(baseUrl, '/props');

  return {
    // The server's real context size, for the memory limit and the reserve.
    // Anything missing, out of range or a failed request falls back to 65,536.
    async memoryLimit() {
      let data;
      try {
        const res = await fetch(propsUrl);
        if (!res || res.status !== 200) return DEFAULT_LIMIT;
        data = await res.json();
      } catch {
        return DEFAULT_LIMIT;
      }
      const n = data && data.default_generation_settings ? data.default_generation_settings.n_ctx : undefined;
      if (typeof n === 'number' && Number.isFinite(n) && n >= MIN_LIMIT && n <= MAX_LIMIT) return n;
      return DEFAULT_LIMIT;
    },

    // Whether the server was started with its vision file; true when it does not say.
    async vision() {
      try {
        const res = await fetch(propsUrl);
        const data = res && res.status === 200 ? await res.json() : null;
        return !(data && data.modalities && data.modalities.vision === false);
      } catch {
        return true;
      }
    },

    async health() {
      // A server that accepts the connection but never answers must not hang
      // the check, so the request races a 3-second timeout.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
      const timedOut = new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('health timeout')), { once: true });
      });
      try {
        const res = await Promise.race([fetch(healthUrl, { signal: controller.signal }), timedOut]);
        return res && res.status === 200 ? 'ready' : 'loading';
      } catch {
        return 'offline';
      } finally {
        clearTimeout(timer);
      }
    },

    // thinkingLimit: at most this many tokens of thinking in this reply.
    async chat({ messages, tools, effort, thinkingLimit, signal, onThinking, onText, onActivity }) {
      if (signal && signal.aborted) {
        return { ok: false, reason: 'The reply was stopped before it started.', stopped: true };
      }

      const body = {
        model: MODEL_NAME,
        messages: sanitizeToolCallArguments(messages),
        stream: true,
        stream_options: { include_usage: true },
        return_progress: true,
        max_tokens: MAX_REPLY_TOKENS,
        chat_template_kwargs: {
          reasoning_effort: typeof effort === 'string' && effort !== '' ? effort : 'xhigh',
        },
      };
      if (Array.isArray(tools) && tools.length > 0) body.tools = tools;
      if (Number.isInteger(thinkingLimit)) body.thinking_budget_tokens = thinkingLimit;

      let res;
      try {
        res = await fetch(chatUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        });
      } catch (err) {
        if (signal && signal.aborted) {
          return { ok: false, reason: 'The reply was stopped before it started.', stopped: true };
        }
        return { ok: false, reason: reasonFromError(err), stopped: false };
      }

      if (res.status !== 200) {
        let detail = '';
        try {
          detail = await res.text();
        } catch {
          detail = '';
        }
        detail = detail.trim();
        if (detail.length > 500) detail = `${detail.slice(0, 500)}…`;
        const reason = detail
          ? `The model server answered with HTTP ${res.status}: ${detail}`
          : `The model server answered with HTTP ${res.status}.`;
        return { ok: false, reason, stopped: false, imageProblem: IMAGE_PROBLEM.test(detail) };
      }

      let reasoning = '';
      let content = '';
      let usage = null;
      let finishReason = null;
      let streamError = null;
      const calls = [];
      // A reply that turns into a loop (loop-guard.js) is cut off here.
      const guard = createLoopGuard();
      let looped = false;

      const parser = createStreamParser((event, data) => {
        switch (event) {
          case 'thinking':
            reasoning += data;
            if (typeof onThinking === 'function') onThinking(data);
            if (guard.push('thinking', data)) looped = true;
            break;
          case 'text':
            content += data;
            if (typeof onText === 'function') onText(data);
            if (guard.push('text', data)) looped = true;
            break;
          case 'tool_call':
            calls.push(data);
            break;
          case 'usage':
            usage = data;
            break;
          case 'error':
            streamError = data;
            break;
          case 'done':
            finishReason = data;
            break;
        }
      }, onActivity);

      let stopped = false;
      let onAbort = null;
      let reader = null;
      if (signal) {
        onAbort = () => {
          stopped = true;
          // Closing the connection stops the model. The cancel is fired
          // without waiting; the loop below notices and keeps what it has.
          if (reader) reader.cancel().catch(() => {});
        };
        signal.addEventListener('abort', onAbort);
      }

      try {
        reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.push(value);
          if (stopped) break;
          if (looped) {
            reader.cancel().catch(() => {});
            break;
          }
        }
        parser.end();
      } catch (err) {
        // A read that fails after the connection died is the stop, not a bug.
        if (!stopped && !(signal && signal.aborted)) {
          if (onAbort) signal.removeEventListener('abort', onAbort);
          return {
            ok: false,
            reason: reasonFromError(err),
            stopped: false,
            message: buildMessage({ reasoning, content, calls }),
            usage,
          };
        }
        stopped = true;
      }
      if (onAbort) signal.removeEventListener('abort', onAbort);

      if (looped && !stopped) {
        return {
          ok: false,
          looped: true,
          reason: 'Qwen4 started repeating the same short lines, so the reply was cut off.',
          stopped: false,
          message: buildMessage({ reasoning, content, calls }),
          usage,
        };
      }

      if (stopped) {
        return {
          ok: false,
          reason: 'The reply was stopped.',
          stopped: true,
          message: buildMessage({ reasoning, content, calls }),
          usage,
          finishReason,
        };
      }

      if (streamError !== null) {
        return {
          ok: false,
          reason: streamErrorReason(streamError),
          stopped: false,
          imageProblem: IMAGE_PROBLEM.test(typeof streamError === 'string' ? streamError : (streamError && streamError.message) || ''),
          message: buildMessage({ reasoning, content, calls }),
          usage,
        };
      }

      // A reply is complete only with a finish_reason. A stream that ends
      // before that is a half answer, not a finished one.
      if (finishReason === null) {
        return {
          ok: false,
          reason: 'The connection to the model was lost before the reply was finished.',
          stopped: false,
          message: buildMessage({ reasoning, content, calls }),
          usage,
        };
      }

      return {
        ok: true,
        message: buildMessage({ reasoning, content, calls }),
        usage,
        finishReason,
      };
    },
  };
}

function buildMessage({ reasoning, content, calls }) {
  const message = { role: 'assistant', content: content === '' ? null : content };
  if (reasoning !== '') message.reasoning_content = reasoning;
  if (calls.length > 0) message.tool_calls = calls;
  return message;
}