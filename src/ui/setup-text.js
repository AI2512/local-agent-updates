// setup-text.js — what "Set up Qwen" says, without DOM: sizes, the sum of the
// choice, and the title, line, steps and buttons for every state of the job.

import { formatTime } from './activity.js';

export const gb = (bytes) => {
  const n = bytes / 1e9;
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)} GB`;
};

// The size next to a model: what is still to download, or that it is here.
export function sizeText({ size, missing }) {
  if (missing === 0) return 'On this PC';
  return missing < size ? `${gb(missing)} left` : gb(size);
}

export function pcText(pc) {
  const ram = `${Math.round(pc.ram / 1024 ** 3)} GB of RAM`;
  if (!pc.card) return `This PC has ${ram}.`;
  return `This PC has an ${pc.card}${pc.cardMemoryMb ? ` with ${Math.round(pc.cardMemoryMb / 1024)} GB` : ''} and ${ram}.`;
}

// What the choice adds up to. Both models share a file, so the sizes of the two
// models cannot simply be added, but only one is chosen at a time.
export function choiceSum(info, { model, vision }) {
  const chosen = info.models.find((m) => m.id === model);
  const missing = (chosen ? chosen.missing : 0) + (vision ? info.vision.missing : 0) + info.runtime.missing;
  if (missing === 0) return 'Everything is already on this PC.';
  const room = info.free === null ? '' : `, ${gb(info.free)} free`;
  return `${gb(missing)} to download${room}`;
}

const STEPS = [
  ['files', 'Download'], ['unpack', 'Unpack llama.cpp, the program that runs Qwen'],
  ['connect', 'Connect Qwen to the app'], ['start', 'Start Qwen'], ['test', 'Get his first answer'],
];

export function stepsOf(job) {
  const order = STEPS.map(([id]) => id);
  const at = job.stage === 'done' ? order.length : job.stage === 'switch' ? 1 : order.indexOf(job.stage);
  return STEPS.map(([id, text], i) => ({ id, text, state: i < at ? 'done' : i === at && job.state !== 'waiting' ? 'active' : 'open' }));
}

export const shareOf = (job) => (job.total > 0 ? Math.min(1, job.done / job.total) : 0);

// The bar's two captions: how much, and how fast or what is going on.
export function progressText(job) {
  const left = `${gb(job.done)} of ${gb(job.total)}`;
  if (job.state === 'paused') return { left, right: 'Paused' };
  if (job.state !== 'running' || job.stage !== 'files') return { left, right: '' };
  if (job.phase === 'waiting') return { left, right: 'No connection, trying again' };
  if (job.phase === 'checking') return { left, right: job.checked === null || job.checked === undefined ? 'Checking the file' : `Checking the file, ${Math.round(job.checked * 100)}%` };
  if (!job.speed) return { left, right: 'Connecting' };
  const speed = `${(job.speed / 1e6).toFixed(1)} MB/s`;
  return { left, right: job.left === null ? speed : `${speed}, about ${formatTime(job.left * 1000)} left` };
}

// Title, line, notice and buttons. The first button is the screen's one ink
// button when it is primary.
export function jobText(job, title) {
  const hide = { id: 'hide', text: 'Use the app meanwhile' };
  switch (job.state) {
    case 'running':
      if (job.stage === 'files') {
        return {
          title: `Downloading ${title}`, line: 'You can close the app. The download goes on from here when you open it again.',
          notice: null, buttons: [{ id: 'pause', text: 'Pause' }, hide, { id: 'cancel', text: 'Choose again' }],
        };
      }
      return {
        title: job.stage === 'start' || job.stage === 'test' ? 'Waking up Qwen4' : `Setting up ${title}`,
        line: job.stage === 'start' ? 'The first start can take a few minutes.' : '', notice: null, buttons: [hide],
      };
    case 'paused':
      return { title: 'Paused', line: 'What is downloaded stays.', notice: null, buttons: [{ id: 'resume', text: 'Continue', primary: true }, hide, { id: 'cancel', text: 'Choose again' }] };
    case 'waiting':
      return {
        title: `${title} is ready to use`, line: 'Switching stops the Qwen4 that is running now and starts this one. It takes about a minute.',
        notice: null, buttons: [{ id: 'switchNow', text: 'Switch now', primary: true }, { id: 'hide', text: 'Later' }],
      };
    case 'done':
      return { title: 'Qwen4 is ready', line: `${title} started and gave his first answer.`, notice: null, buttons: [{ id: 'hide', text: 'Start working', primary: true }] };
    default:
      return { title: 'The setup stopped', line: 'What is downloaded stays.', notice: job.reason, buttons: [{ id: 'resume', text: 'Try again', primary: true }, { id: 'cancel', text: 'Choose again' }, hide] };
  }
}

// The button in the top bar that leads to the page, or null.
export function barText(job, needsModel) {
  if (job && job.state === 'running') return { button: job.stage === 'files' ? `Downloading Qwen4, ${Math.floor(shareOf(job) * 100)}%` : 'Setting up Qwen4' };
  if (job && job.state === 'paused') return { button: `Download paused at ${Math.floor(shareOf(job) * 100)}%` };
  if (job && job.state === 'waiting') return { button: 'Switch Qwen4' };
  if (job && job.state === 'failed') return { button: 'The setup stopped' };
  return needsModel ? { button: 'Set up Qwen' } : null;
}
