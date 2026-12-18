// activity.js — what a task is doing right now, without DOM: the phase, the
// steps, the time and the writing speed, from the same events the conversation
// gets. Reading the conversation and writing a file take the model minutes
// without a word to show, and this says so.

import { toolLabel } from './tool-label.js';

const SPEED_WINDOW_MS = 5000;
const READ_WORTH_SHOWING = 3000; // tokens; a shorter read is over before it can be seen

const fileName = (path) => String(path).split(/[\\/]/).pop();

export function formatTime(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

// The line for a tool that runs now.
function runningLabel(name, args) {
  if (name === 'run_command') return 'Running a command';
  if (name === 'read_file' || name === 'list_files' || name === 'find_files' || name === 'search_text') return 'Looking through files';
  if (/^(browser|web)_/.test(name)) return 'Using the web';
  if (/^(computer|screen|mouse)_/.test(name)) return 'Using the computer';
  if (name === 'view_image') return args && args.path ? `Looking at ${fileName(args.path)}` : 'Looking at a picture';
  if (name === 'edit_file' || name === 'write_file') return args && args.path ? `Saving ${fileName(args.path)}` : 'Saving a file';
  return toolLabel(name, args);
}

function writingLabel({ name, path }) {
  if (name === 'run_command') return 'Writing a command';
  if (name === 'edit_file' || name === 'write_file') return path ? `Writing ${fileName(path)}` : 'Writing a file';
  return 'Preparing the next step';
}

function parse(args) {
  try {
    return JSON.parse(args);
  } catch {
    return {};
  }
}

export function createActivity({ now = () => Date.now() } = {}) {
  let running = false;
  let startedAt = 0;
  let endedAt = 0;
  let endReason = null;
  let steps = 0;
  let phase = 'idle';
  let label = '';
  let tool = null; // the name of the tool that runs now
  let phaseAt = 0;
  let progress = null; // 0 to 1 while a long read goes on
  let size = null; // characters of the file being written
  let pieces = 0;
  let samples = []; // { at, count }: the tokens of the last 5 seconds

  function enter(nextPhase, nextLabel) {
    if (phase !== nextPhase || label !== nextLabel) phaseAt = now();
    phase = nextPhase;
    label = nextLabel;
    if (nextPhase !== 'reading') progress = null;
    if (nextPhase !== 'writing') size = null;
  }

  function count(n) {
    const at = now();
    samples.push({ at, count: n });
    while (samples.length > 0 && at - samples[0].at > SPEED_WINDOW_MS) samples.shift();
  }

  function apply(event) {
    if (!event) return;
    if (event.type === 'task-start') {
      running = true;
      startedAt = now();
      endReason = null;
      steps = 0;
      samples = [];
      enter('starting', 'Starting');
      return;
    }
    if (!running) return;
    switch (event.type) {
      case 'activity':
        if (event.phase === 'reading') {
          const left = event.total - event.cached;
          enter('reading', 'Reading the conversation');
          progress = left >= READ_WORTH_SHOWING ? Math.min(1, Math.max(0, (event.done - event.cached) / left)) : null;
        } else if (event.phase === 'writing') {
          enter('writing', writingLabel(event));
          size = event.chars;
          count(event.pieces > pieces ? event.pieces - pieces : event.pieces);
          pieces = event.pieces;
        } else if (event.phase === 'shortening') {
          enter('shortening', 'Summarizing the older part of the conversation');
          progress = event.total > 0 ? Math.min(1, event.done / event.total) : null;
        }
        break;
      case 'thinking':
        enter('thinking', 'Thinking');
        count(1);
        break;
      case 'text':
        enter('answering', 'Writing the answer');
        count(1);
        break;
      case 'tool-start':
        steps += 1;
        tool = event.name;
        enter('tool', runningLabel(event.name, parse(event.args)));
        break;
      case 'approval':
        enter('approval', 'Waiting for you');
        break;
      case 'approval-decided':
      case 'approval-done':
        if (phase === 'approval') enter('tool', 'Going on');
        break;
      case 'turn-end':
        pieces = 0;
        break;
      case 'task-end':
        running = false;
        endedAt = now();
        endReason = event.reason;
        enter('idle', '');
        break;
      default:
        break;
    }
  }

  function speed() {
    if (!['thinking', 'answering', 'writing'].includes(phase) || samples.length < 2) return null;
    const recent = samples.filter((s) => now() - s.at <= SPEED_WINDOW_MS);
    if (recent.length < 2) return null;
    const seconds = (now() - recent[0].at) / 1000;
    if (seconds < 1.5) return null;
    return Math.round(recent.reduce((sum, s) => sum + s.count, 0) / seconds);
  }

  function snapshot() {
    return {
      running, phase, label, steps, progress, size,
      phaseMs: now() - phaseAt,
      totalMs: (running ? now() : endedAt) - startedAt,
      speed: speed(),
      finished: !running && endReason === 'done',
      tool: phase === 'tool' ? tool : null,
      ended: running ? null : endReason,
    };
  }

  return { apply, snapshot };
}
