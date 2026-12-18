// night.js — night mode: Qwen works until the morning while this watches over him.
//
// It looks once a minute and writes a check every hour or two: the steps, the
// heat, the free space. What cannot wait until the morning goes to Telegram at
// once: the card is too hot, nothing moves any more, Qwen4 does not come back, the
// disk is nearly full. In the morning, or when all work is done, it writes a
// summary into dataDir\nights and shows it.
//
// It never ends, stops or starts a task. Crashes are handled by the starter and
// by auto-continue.js; this only counts them.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;
const MINUTE = 60000;
const HOT = 87; // NVIDIA aims to stay under this
const TOO_HOT = 90;
const QUIET_MS = 20 * MINUTE; // without a sign of life; a command may run for an hour
const COMMAND_MS = 65 * MINUTE;
const GONE_MS = 4 * MINUTE;
const IDLE_MS = 3 * MINUTE;
const LOW_DISK = 5e9;

// "08:00" → the next time it is that late.
export function nextTime(text, from) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text));
  if (!m) return null;
  const at = new Date(from);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at.getTime() <= from) at.setDate(at.getDate() + 1);
  return at.getTime();
}

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
export function duration(ms) {
  const minutes = Math.round(ms / MINUTE);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// The summary as a message for Telegram.
export function summaryText(n) {
  const lines = [n.reason === 'done' ? `All work is done since ${clock(n.endedAt)}.` : n.stillRunning ? 'The night is over. Qwen still works.' : 'The night is over.'];
  lines.push(`He worked ${duration(n.worked)} and took ${n.steps} steps.${n.maxTemp ? ` Warmest: ${n.maxTemp} °C.` : ''}`);
  for (const t of n.tasks) lines.push(`${t.reason === 'done' ? 'Done' : t.reason === 'error' ? 'Ended with an error' : 'Stopped'}: ${t.title}`);
  if (n.problems.length > 0) lines.push(`Problems: ${n.problems.map((p) => `${clock(p.at)} ${p.text}`).join('; ')}`);
  return lines.join('\n');
}

export function createNight({
  dataDir, getState, machineInfo, freeSpace, tell, emit, keepAwake, screen,
  now = () => Date.now(), every = setInterval, clear = clearInterval,
}) {
  let night = null; // the running one
  let last = null; // the summary nobody has seen yet
  let timer = null;
  let signs = { at: 0, command: false }; // the last sign of life
  let trouble = new Map(); // kind -> when it was told last
  let goneSince = null;
  let idleSince = null;

  const view = () => (night === null ? null : { ...night, checks: [...night.checks], problems: [...night.problems], tasks: [...night.tasks] });

  function problem(kind, text, { again = 60 * MINUTE } = {}) {
    const told = trouble.get(kind);
    if (told !== undefined && now() - told < again) return;
    trouble.set(kind, now());
    night.problems.push({ at: now(), text });
    tell(`Night mode: ${text}`);
    emit({ type: 'night' });
  }

  function writeCheck(state) {
    const before = night.checks.at(-1) || { steps: 0, replies: 0, tokens: 0 };
    night.checks.push({
      at: now(), steps: night.steps, replies: night.replies, tokens: night.tokens,
      newSteps: night.steps - before.steps, maxTemp: night.sinceTemp, working: state.running.length > 0, problems: night.problems.length,
    });
    night.sinceTemp = 0;
    emit({ type: 'night' });
  }

  async function finish(reason, stillRunning) {
    const done = { ...night, endedAt: now(), reason, stillRunning };
    delete done.sinceTemp;
    night = null;
    clear(timer);
    timer = null;
    last = done;
    if (!stillRunning) keepAwake(false); // otherwise when his last task ends (onEvent)
    tell(summaryText(done));
    emit({ type: 'night' });
    try {
      const dir = win.join(dataDir, 'nights');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(win.join(dir, `${new Date(done.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`), JSON.stringify({ ...done, seen: false }, null, 2));
    } catch {
      // The summary is still shown; only the file is missing.
    }
    return done;
  }

  let looking = false;
  async function look() {
    if (night === null || looking) return;
    looking = true;
    try {
      const [state, card, free] = await Promise.all([getState(), machineInfo().catch(() => ({ ok: false })), freeSpace().catch(() => null)]);
      if (night === null) return;
      const busy = state.running.length > 0;
      const pending = busy || state.continuing || (state.queue.length > 0 && !state.queuePaused);
      if (busy) night.worked += Math.min(2 * MINUTE, now() - night.lookedAt);
      night.lookedAt = now();
      if (card.ok) {
        night.maxTemp = Math.max(night.maxTemp, card.temperature);
        night.sinceTemp = Math.max(night.sinceTemp, card.temperature);
        if (card.temperature >= HOT || card.slowed) night.hotMinutes += 1;
        if (card.temperature >= TOO_HOT || card.slowed) problem('hot', `the graphics card is at ${card.temperature} °C${card.slowed ? ' and slows down because of the heat' : ''}.`);
      }
      if (free !== null && free < LOW_DISK) problem('disk', `only ${(free / 1e9).toFixed(1)} GB are free on the disk.`, { again: Infinity });
      if (state.approvals.length > 0) problem('card', 'Qwen waits for your OK.', { again: Infinity });
      if (busy && state.approvals.length === 0 && now() - signs.at > (signs.command ? COMMAND_MS : QUIET_MS)) {
        problem('quiet', `nothing has moved for ${duration(now() - signs.at)}.`);
      }
      if (pending && state.model === 'offline') {
        goneSince = goneSince || now();
        if (now() - goneSince > GONE_MS) problem('gone', 'Qwen4 stopped and did not come back.');
      } else goneSince = null;

      if (now() >= night.nextCheck) {
        writeCheck(state);
        night.nextCheck += night.every * 60 * MINUTE;
      }
      if (now() >= night.until) {
        await finish('morning', busy);
        return;
      }
      if (pending || state.approvals.length > 0) idleSince = null;
      else {
        idleSince = idleSince || now();
        if (now() - idleSince >= IDLE_MS) await finish('done', false);
      }
    } finally {
      looking = false;
    }
  }

  function onEvent(event) {
    if (!event || typeof event.type !== 'string') return;
    if (['thinking', 'text', 'activity', 'tool-start', 'tool-output', 'tool-end', 'turn-end', 'task-start', 'change-saved'].includes(event.type)) {
      signs = { at: now(), command: event.type === 'tool-start' ? event.name === 'run_command' : event.type === 'tool-output' ? signs.command : false };
    }
    if (night === null) {
      if (event.type === 'task-end' && last !== null && last.stillRunning) {
        last = { ...last, stillRunning: false };
        keepAwake(false);
      }
      return;
    }
    if (event.type === 'tool-start') night.steps += 1;
    else if (event.type === 'turn-end') {
      night.replies += 1;
      night.tokens += event.tokens || 0;
    } else if (event.type === 'change-saved') night.changes += 1;
    else if (event.type === 'loop') night.loops += 1;
    else if (event.type === 'auto-continue' && event.state === 'resumed') night.restarts += 1;
    else if (event.type === 'task-end') {
      const ended = { at: now(), taskId: event.taskId, title: 'A task', reason: event.reason };
      night.tasks.push(ended);
      getState().then((s) => { ended.title = (s.tasks.find((t) => t.id === event.taskId) || ended).title; }).catch(() => {});
    }
  }

  return {
    onEvent,
    look,
    isOn: () => night !== null,
    current: () => ({ ok: true, night: view(), summary: last }),
    async start({ until, hours = 2, black = true }) {
      if (night !== null) return { ok: false, reason: 'Night mode is already on.' };
      const end = nextTime(until, now());
      if (end === null) return { ok: false, reason: 'Choose a time for the morning, for example 08:00.' };
      const state = await getState();
      if (state.running.length === 0 && state.queue.length === 0) return { ok: false, reason: 'Start a task first. Qwen has nothing to do tonight.' };
      night = {
        startedAt: now(), until: end, every: Math.min(4, Math.max(1, hours)), nextCheck: 0, lookedAt: now(), black,
        worked: 0, steps: 0, replies: 0, tokens: 0, changes: 0, loops: 0, restarts: 0, maxTemp: 0, sinceTemp: 0, hotMinutes: 0,
        tasks: [], checks: [], problems: [],
      };
      night.nextCheck = night.startedAt + night.every * 60 * MINUTE;
      signs = { at: now(), command: false };
      trouble = new Map();
      goneSince = null;
      idleSince = null;
      last = null;
      keepAwake(true);
      timer = every(look, MINUTE);
      if (black) screen.on();
      emit({ type: 'night' });
      return { ok: true, night: view() };
    },
    // The person ends it: the summary comes right away.
    async stop() {
      if (night === null) return { ok: false, reason: 'Night mode is not on.' };
      const state = await getState();
      return { ok: true, summary: await finish('stopped', state.running.length > 0) };
    },
    seen() {
      last = null;
      emit({ type: 'night' });
      return { ok: true };
    },
  };
}
