// starter.js — fills starter-template.txt and saves it as "Start Qwen4.bat" in
// the model folder: the same tuned settings as the one this app was built with,
// for the chosen model.
//
// The text is a file of its own on purpose: Windows Defender took a script
// written inside this file for a trojan and removed it (17 December 2026).
//
// The starter works from its own place (%~dp0), so it holds no path of this PC,
// can be started by hand too, and the folder can be moved. It is plain ASCII with
// Windows line ends: cmd.exe reads anything else wrongly.

import fs from 'node:fs/promises';
import path from 'node:path';
import { STARTER_NAME } from './chosen.js';

const win = path.win32;
const TEMPLATE = new URL('./starter-template.txt', import.meta.url);

export async function starterText({ model, vision, threads, loadMode = 'none', port = 8080 }) {
  for (const name of [model, vision].filter(Boolean)) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`The file name ${name} cannot go into the starter.`);
  }
  const command = [
    '"llama.cpp\\llama-server.exe"', `-m "models\\${model}"`, '--alias qwen4', '--host 127.0.0.1', `--port ${port}`, '--cors-origins localhost',
    '--jinja', '-np 1', '-c 131072', '-ctk q8_0', '-ctv q8_0', '-fa on', '-ub 2048', `-t ${threads}`, `--load-mode ${loadMode}`, '--lazy-mode on',
    '--cache-ram 1024', '--min-p 0', ...(vision ? [`--mmproj "models\\${vision}"`, '--no-mmproj-offload'] : []),
    '--reasoning-budget 10000', '--reasoning-budget-message "I have thought enough. Now I give my answer or make the next tool call."',
    '--log-file "logs\\qwen4-run%TRIES%.log"',
  ].join(' ');
  const template = await fs.readFile(TEMPLATE, 'latin1');
  return template.replace('{{PORT}}', () => String(port)).replace('{{COMMAND}}', () => command).replace(/\r?\n/g, '\r\n');
}

// Written next to its final name first, so a crash never leaves half a starter.
export async function writeStarter(folder, options) {
  const file = win.join(folder, STARTER_NAME);
  const temp = `${file}.new`;
  await fs.writeFile(temp, await starterText(options), 'latin1');
  await fs.rename(temp, file);
  return file;
}
