// night-checks.js — what could go wrong tonight, looked at before night mode
// starts. Each line is { id, ok, text, fix }: fix names what the window can do.

import path from 'node:path';
import { nextTime } from './night.js';

const win = path.win32;

function ask(execFile, file, args) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });
}

// Until when Windows Update is paused, and whether it already wants a restart.
export async function readUpdates({ execFile, env = process.env }) {
  const reg = win.join(env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  const [pause, restart] = await Promise.all([
    ask(execFile, reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\WindowsUpdate\\UX\\Settings', '/v', 'PauseUpdatesExpiryTime']),
    ask(execFile, reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired']),
  ]);
  const m = /REG_SZ\s+(\S+)/.exec(pause || '');
  return { pausedUntil: m ? Date.parse(m[1]) || 0 : 0, wantsRestart: restart !== null };
}

export function nightChecks({ state, updates, onBattery, free, telegram, until, now }) {
  const list = [];
  const add = (id, ok, text, fix = null) => list.push({ id, ok, text, fix });
  const prefs = state.preferences || {};
  const running = state.tasks.find((t) => state.running.includes(t.id));
  const waiting = state.queue.length;
  const more = waiting === 0 ? '' : waiting === 1 ? ', and 1 task waits in line' : `, and ${waiting} tasks wait in line`;
  if (running) add('work', true, `Qwen works on "${running.title}"${more}.`);
  else if (waiting > 0) add('work', !state.queuePaused, state.queuePaused ? 'Tasks wait in line, but the line is stopped.' : `${waiting} ${waiting === 1 ? 'task waits' : 'tasks wait'} in line.`, state.queuePaused ? 'line' : null);
  else add('work', false, 'Qwen has nothing to do. Start a task first.');
  const lock = state.folderLock && state.folderLock.ok;
  if (prefs.commandsWithoutAsking && lock) add('ask', true, 'Commands run without asking, inside his folders only.');
  else add('ask', false, 'Commands still ask you first, so he may wait all night for an answer.', lock ? 'ask' : null);
  add('power', !onBattery, onBattery ? 'The PC runs on its battery. Plug it in.' : 'The PC is plugged in. Leave the lid open.');
  const end = nextTime(until, now) || now;
  if (updates.wantsRestart) add('updates', false, 'Windows wants to restart for an update and may do it tonight.', 'updates');
  else add('updates', updates.pausedUntil >= end, updates.pausedUntil >= end ? 'Windows updates are paused until after the night.' : 'Windows updates are not paused, so Windows may restart tonight.', updates.pausedUntil >= end ? null : 'updates');
  if (free !== null) add('disk', free >= 10e9, `${Math.round(free / 1e9)} GB are free on the disk.`);
  if (prefs.computerUse) add('computer', false, 'Computer use is on. With a black screen he would click on black.', 'computer');
  add('telegram', telegram, telegram ? 'Problems come to your Telegram at once.' : 'Telegram is not connected, so you hear about problems in the morning.');
  return list;
}
