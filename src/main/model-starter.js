// model-starter.js — opens the user's model starter (Start Qwen4.bat) in its own
// minimized window (moved out of controller.js unchanged).

import path from 'node:path';

const win = path.win32;

// "Faster rewriting": llama.cpp guesses ahead from the text it has already seen.
// Measured on this laptop on 2026-12-16: about a quarter faster when Qwen4 writes a
// file again with small changes, the same otherwise. The other ways to guess ahead
// (the model's own MTP part) were slower here, because half of the model is in RAM.
// llama-server takes it from the environment, so the starter file stays as it is.
export const speedEnv = (preferences) => (preferences && preferences.fasterRewriting ? { LLAMA_ARG_SPEC_TYPE: 'ngram-mod' } : {});

export async function startModelWith({ settingsState, baseEnv, spawn, extraEnv = {} }) {
  if (!settingsState.ok) return { ok: false, reason: settingsState.reason };
  const starter = settingsState.settings.modelStarter;
  if (!starter) return { ok: false, reason: 'Qwen4 is not installed yet. Open Settings and choose "Set up Qwen".' };
  const systemRoot = baseEnv.SystemRoot || 'C:\\Windows';
  let child;
  try {
    child = spawn(
      win.join(systemRoot, 'System32', 'cmd.exe'),
      ['/d', '/s', '/c', `"start "" /min "${starter}""`],
      {
        cwd: win.dirname(starter),
        env: { ...baseEnv, ...extraEnv, QWEN_NO_BROWSER: '1' },
        windowsVerbatimArguments: true,
        detached: true,
        windowsHide: true,
      },
    );
  } catch (err) {
    return { ok: false, reason: `The model starter could not be opened: ${err && err.message ? err.message : err}` };
  }
  // The window stays open when the app closes.
  if (child && typeof child.unref === 'function') child.unref();
  return { ok: true };
}
