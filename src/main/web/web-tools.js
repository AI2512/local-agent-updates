// web-tools.js — the web tools, as an extension for the task runner
// (task-extras.js). On when the "Use the web" switch is on; the browser choice
// picks Qwen's own browser or the extension in the person's. Both
// backends answer the same calls (see own-browser.js).

import { webToolDefinitions, webRule, formatPage, formatSearch, urlProblem } from '../../core/web-format.js';

function wholeNumber(value) {
  return Number.isInteger(value) && value > 0;
}

const stoppedResult = () => ({ text: 'Stopped by the person.', failed: false });

// Stop must end the step even when the browser never answers: the call ends
// at the stop, and whatever the browser was still doing is left behind.
function untilStopped(promise, signal) {
  if (!signal) return promise;
  let onAbort = null;
  const stopped = new Promise((resolve) => {
    onAbort = () => resolve(stoppedResult());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, stopped]).finally(() => signal.removeEventListener('abort', onAbort));
}

export function createWebExtension({ backends }) {
  return {
    enabled: (prefs) => prefs.webAccess === true,
    definitions: () => webToolDefinitions(),
    rule: (prefs) => webRule(prefs.browser),
    tools({ task, folder, prefs, askPerson }) {
      const backend = backends[prefs.browser] || backends.own;
      const base = { taskId: task.id, folder, askPerson };
      const wrap = (fn) => async ({ callId, args, signal, emit }) => {
        if (signal && signal.aborted) return stoppedResult();
        try {
          return await untilStopped(fn(args || {}, { ...base, callId, signal, emit }), signal);
        } catch (err) {
          return { text: err && err.message ? err.message : String(err), failed: true };
        }
      };
      const pageResult = (result) => ({ text: formatPage(result, result && result.note ? result.note : ''), failed: false });
      const needN = (args) => {
        if (!wholeNumber(args.n)) throw new Error('n must be the element number, a whole number from the last page you read, for example 3.');
      };
      return new Map([
        ['web_search', wrap(async (args, ctx) => {
          if (typeof args.query !== 'string' || args.query.trim() === '') throw new Error('The query argument is missing. Give what to search for.');
          const found = await backend.search(args.query.trim(), ctx);
          return { text: formatSearch(args.query.trim(), found.results), failed: false };
        })],
        ['browser_open', wrap(async (args, ctx) => {
          const problem = urlProblem(args.url);
          if (problem) throw new Error(problem);
          return pageResult(await backend.open(args.url.trim(), ctx));
        })],
        ['browser_read', wrap(async (args, ctx) => {
          if (args.part !== undefined && !wholeNumber(args.part)) throw new Error('part must be a whole number, counted from 1.');
          return pageResult(await backend.read(args.part || 1, ctx));
        })],
        ['browser_click', wrap(async (args, ctx) => {
          needN(args);
          return pageResult(await backend.click(args.n, ctx));
        })],
        ['browser_type', wrap(async (args, ctx) => {
          needN(args);
          if (typeof args.text !== 'string') throw new Error('The text argument is missing. Give the text to type.');
          if (args.submit !== undefined && typeof args.submit !== 'boolean') throw new Error('submit must be true or false.');
          return pageResult(await backend.type(args.n, args.text, args.submit === true, ctx));
        })],
        ['browser_scroll', wrap(async (args, ctx) => {
          if (args.direction !== 'up' && args.direction !== 'down') throw new Error('direction must be "up" or "down".');
          return pageResult(await backend.scroll(args.direction, ctx));
        })],
        ['browser_back', wrap(async (_args, ctx) => pageResult(await backend.back(ctx)))],
        ['browser_screenshot', wrap(async (_args, ctx) => {
          const shot = await backend.screenshot(ctx);
          return { text: `A screenshot of ${shot.title || 'the page'} (${shot.url}) follows.`, failed: false, images: [shot.image] };
        })],
      ]);
    },
  };
}
