// chosen.js — which model "Set up Qwen" connected: model.json in the app's data.
// It goes before config\settings.json, whose starter stays as the fallback.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;
export const STARTER_NAME = 'Start Qwen4.bat';

export async function readChosen(dataDir) {
  try {
    const data = JSON.parse(await fs.readFile(win.join(dataDir, 'model.json'), 'utf8'));
    if (typeof data.starter !== 'string' || !win.isAbsolute(data.starter)) return null;
    if (!(await fs.stat(data.starter)).isFile()) return null;
    return { starter: data.starter, folder: win.dirname(data.starter), model: data.model || null, vision: data.vision === true };
  } catch {
    return null; // none yet, or its folder is gone
  }
}

export async function writeChosen(dataDir, { starter, model = null, vision = false }) {
  const file = win.join(dataDir, 'model.json');
  await fs.writeFile(`${file}.new`, `${JSON.stringify({ starter, model, vision }, null, 2)}\n`);
  await fs.rename(`${file}.new`, file);
}

// Git is optional on an installed app: used when the PC has it.
export async function findGit(env = process.env) {
  const places = [
    env.ProgramFiles && win.join(env.ProgramFiles, 'Git', 'cmd', 'git.exe'),
    env.LOCALAPPDATA && win.join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe'),
    ...String(env.Path || env.PATH || '').split(';').filter((d) => win.isAbsolute(d)).map((d) => win.join(d, 'git.exe')),
  ].filter(Boolean);
  for (const place of places) {
    if (await fs.stat(place).then((s) => s.isFile(), () => false)) return place;
  }
  return '';
}
