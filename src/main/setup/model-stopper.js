// model-stopper.js — stops the Qwen4 that "Start Qwen4.bat" runs, to switch to
// another model. It ends only a llama-server that listens on the app's address
// and whose window runs a Start Qwen4.bat; any other program is left alone.

import path from 'node:path';

const win = path.win32;

const question = (port) => [
  '$ErrorActionPreference="Stop"',
  `$c=Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -First 1`,
  '$p=Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"',
  '$w=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"',
  '@{ name=$p.Name; window=[int]$w.ProcessId; windowName=$w.Name; command=$w.CommandLine } | ConvertTo-Json -Compress',
].join('; ');

export function createModelStopper({ execFile, env = process.env }) {
  const system = win.join(env.SystemRoot || 'C:\\Windows', 'System32');
  const run = (file, args) => new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 20000 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });

  return async function stopModel(modelUrl) {
    const port = Number(new URL(modelUrl).port);
    const answer = await run(win.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', question(port)]);
    let found = null;
    try {
      found = JSON.parse(answer);
    } catch {
      found = null;
    }
    const ours = found && /^llama-server\.exe$/i.test(found.name) && /^cmd\.exe$/i.test(found.windowName || '') && /Start Qwen4\.bat/i.test(found.command || '');
    if (!ours || !(found.window > 4)) return { ok: false, reason: 'Qwen4 was started by another program. Close it there, then try again.' };
    const ended = await run(win.join(system, 'taskkill.exe'), ['/PID', String(found.window), '/T', '/F']);
    return ended === null ? { ok: false, reason: 'Qwen4 could not be stopped. Close its window, then try again.' } : { ok: true };
  };
}
