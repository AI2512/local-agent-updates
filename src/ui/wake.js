// wake.js — Qwen4 waking up, without DOM: from the press of Start, through the
// loading, to "ready" or the reason why not.
//
// The server does not say how far it is, so the share is the time that passed
// against the time the last start took (kept in localStorage). It slows down
// near the end and never says it is done before it is.

const USUAL_MS = 22000;
const READY_MS = 4000; // how long "Qwen4 is ready" stays
const GRACE_MS = 8000; // after Start, "offline" is normal for this long
const KEY = 'wake-ms';

export function createWake({ now = () => Date.now(), memory = null } = {}) {
  let since = null; // when this start began, or null when none is going on
  let pressedAt = 0;
  let readyAt = null;
  let failed = null;
  let last = null;
  let usual = USUAL_MS;
  const saved = memory ? Number(memory.getItem(KEY)) : NaN;
  if (saved >= 3000 && saved <= 300000) usual = saved;

  function press() {
    pressedAt = now();
    since = now();
    readyAt = null;
    failed = null;
  }

  // What getState says: the model's status and how its last start went.
  function see(status, start) {
    const was = last;
    last = status;
    if (status === 'ready') {
      if (since !== null) {
        const took = now() - since;
        if (took >= 3000 && took <= 300000) {
          usual = took;
          if (memory) memory.setItem(KEY, String(Math.round(took)));
        }
        readyAt = now();
      }
      since = null;
      failed = null;
      return;
    }
    if (status === 'loading') {
      // A start the person did not press: the window opened while it was loading,
      // or the starter tried again after a crash.
      if (since === null) since = start && start.startedAt && now() - start.startedAt < 300000 ? start.startedAt : now();
      failed = null;
      return;
    }
    // Offline: right after Start that is normal; with a failure in the log it is not.
    const freshFailure = start && start.failure && start.startedAt >= pressedAt - 1000 ? start : null;
    if (freshFailure && (since !== null || was === null || failed !== null)) {
      failed = { reason: start.failure, retrying: start.retrying === true, tries: start.tries };
      since = null;
    } else if (since !== null && now() - Math.max(since, pressedAt) > GRACE_MS && was !== null) {
      since = null;
    }
  }

  function view() {
    if (since !== null) {
      const ms = now() - since;
      const t = ms / usual;
      return { phase: 'waking', ms, share: t < 0.8 ? t : 1 - 0.2 * Math.exp(-(t - 0.8) / 0.2) };
    }
    if (readyAt !== null && now() - readyAt < READY_MS) return { phase: 'ready' };
    if (failed !== null) return { phase: 'failed', ...failed };
    return null;
  }

  return { press, see, view, isWaking: () => since !== null || (failed !== null && failed.retrying) };
}

// The sentence for a failed start.
export function failedText({ reason, retrying, tries }) {
  const next = retrying ? ` It tries again by itself${tries > 0 ? ` (try ${tries + 1} of 10)` : ''}.` : ' Press Start Qwen4 to try again.';
  return `Qwen4 did not start. ${reason}${next}`;
}
