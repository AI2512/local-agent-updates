// auto-continue.js — a task that lost the model goes on by itself.
//
// When Qwen4 crashes in the middle of a run, Start Qwen4.bat starts it again,
// but the task had already ended with "Lost connection" and waited for a click,
// which at night means until the morning. With "Run commands without asking" on
// (the mode where a task works until it is done), this waits until the model is
// ready again and continues the task.
//
// It waits at most 15 minutes. A run that loses the model again within
// 2 minutes counts as a failed try; after 5 of those in a row it gives up, so a
// model that crashes on the same step every time does not go round all night.
// Any new run, Stop ("Don't continue" in the window) or deleting the task ends
// the wait.

const CHECK_MS = 5000;
const WAIT_MAX_MS = 15 * 60 * 1000;
const SHORT_RUN_MS = 2 * 60 * 1000;
const MAX_SHORT_RUNS = 5;

export function createAutoContinue({
  health, enabled, resume, emit,
  now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let waiting = null; // { taskId, since, timer }
  let startedAt = 0;
  let shortRuns = 0;

  function endWait() {
    if (waiting === null) return null;
    const { taskId, timer } = waiting;
    clearTimer(timer);
    waiting = null;
    return taskId;
  }

  function say(taskId, state) {
    emit({ type: 'auto-continue', taskId, state });
  }

  function schedule() {
    const timer = setTimer(check, CHECK_MS);
    // The wait never keeps the app open by itself.
    if (timer && typeof timer.unref === 'function') timer.unref();
    waiting.timer = timer;
  }

  async function check() {
    const mine = waiting;
    if (mine === null) return;
    let status = 'offline';
    try {
      status = await health();
    } catch {
      status = 'offline';
    }
    if (waiting !== mine) return; // cancelled while the server was asked
    if (!enabled() || now() - mine.since > WAIT_MAX_MS) {
      say(endWait(), 'gave-up');
      return;
    }
    if (status !== 'ready') {
      schedule();
      return;
    }
    const taskId = endWait();
    const result = await resume(taskId);
    say(taskId, result && result.ok ? 'resumed' : 'gave-up');
  }

  function onEvent(event) {
    if (!event) return;
    if (event.type === 'task-start') {
      endWait();
      startedAt = now();
      return;
    }
    if (event.type !== 'task-end') return;
    const lost = event.reason === 'error' && event.connectionLost === true;
    if (!lost || now() - startedAt >= SHORT_RUN_MS) shortRuns = 0;
    if (!lost || !enabled()) return;
    if (shortRuns >= MAX_SHORT_RUNS) {
      shortRuns = 0;
      say(event.taskId, 'gave-up');
      return;
    }
    shortRuns += 1;
    endWait();
    waiting = { taskId: event.taskId, since: now(), timer: null };
    schedule();
    say(event.taskId, 'waiting');
  }

  // True when this task was waiting and now is not.
  function cancel(taskId) {
    if (waiting === null || waiting.taskId !== taskId) return false;
    endWait();
    shortRuns = 0;
    say(taskId, 'cancelled');
    return true;
  }

  return { onEvent, cancel, waitingFor: () => (waiting === null ? null : waiting.taskId) };
}
