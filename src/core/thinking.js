// thinking.js — how much one step may think.
//
// The depth ("low", "high", "xhigh") is written at the top of the conversation
// by the model's template, so changing it between steps would make the model
// read everything again. "auto" (Smart in the window) keeps the deepest one and
// limits the length instead, which the server takes with each request: the steps
// that decide something think as long as they want, the routine ones in between
// think less. On 2026-12-15 a Deep run spent 202 of 254 minutes writing, mostly
// thinking up to the limit before small steps.

export const EFFORTS = ['low', 'high', 'xhigh', 'auto'];

const ROUTINE_TOKENS = 3000;
const DEEP_AT_START = 2; // the first steps of a run: understanding the task and planning

// What a request asks for: the template's depth, and the limit or null for the
// server's own (--reasoning-budget in Start Qwen4.bat).
export function createThinking() {
  let deepSteps = DEEP_AT_START;
  return {
    next(effort) {
      const deep = deepSteps > 0;
      if (deep) deepSteps -= 1;
      if (effort !== 'auto') return { effort, limit: null };
      return { effort: 'xhigh', limit: deep ? null : ROUTINE_TOKENS };
    },
    // Something needs thought: a failed step, the review, a cut-off reply.
    deeper(steps = 1) {
      deepSteps = Math.max(deepSteps, steps);
    },
  };
}

// Whether a tool's answer is a reason to think: it failed, or a command or a
// test ended with an error.
export function needsThought(outcome) {
  if (!outcome) return false;
  return outcome.failed === true || /^The command finished with exit code (?!0\b)/.test(String(outcome.text));
}
