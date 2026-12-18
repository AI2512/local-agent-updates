// protected.js — the folders Qwen never gets (moved out of main.js).

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;

// The folders that can never be allowed, and neither can any folder that
// contains one of them or lies inside one of them.
export function protectedPaths(dataDir, appDir, homeDir) {
  const paths = [];
  const add = (p) => {
    if (typeof p === 'string' && p !== '') paths.push(p);
  };
  const env = process.env;
  add(env.SystemRoot);
  add(env.ProgramFiles);
  add(env['ProgramFiles(x86)']);
  add(env.ProgramData);
  add(env.APPDATA || win.join(homeDir, 'AppData'));
  add(env.LOCALAPPDATA);
  add(win.join(homeDir, '.ssh'));
  add(appDir);
  add(dataDir);
  return paths;
}

// The Node runtime folder comes from the settings file itself, read raw here
// because the controller loads the settings later. On an installed app it lies
// inside the app's folder, which is protected anyway.
export async function nodeRuntimeDir(settingsFile) {
  try {
    const data = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
    if (typeof data.nodePath === 'string' && data.nodePath !== '') return win.dirname(win.resolve(win.dirname(win.dirname(settingsFile)), data.nodePath));
  } catch {
    // The controller reports the problem in the window.
  }
  return null;
}
