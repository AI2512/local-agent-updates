// helper-build.js: compiles a C# helper (src\helper\*.cs) on this PC.
//
// The helpers are compiled the first time they are needed, with the C#
// compiler that comes with Windows, into binDir\<name>.exe. A hash of the
// source sits next to the exe, so a changed source is compiled again.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';

const win = path.win32;

export function frameworkDir(env = process.env) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  return win.join(root, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
}

// what: the words for error messages, e.g. "the computer-use helper".
export async function compileHelper({ sourceFile, binDir, name, refs = [], what, env = process.env }) {
  const source = fs.readFileSync(sourceFile, 'utf8');
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
  const exe = win.join(binDir, `${name}.exe`);
  const stamp = win.join(binDir, `${name}.hash`);
  try {
    if (fs.existsSync(exe) && fs.readFileSync(stamp, 'utf8').trim() === hash) return exe;
  } catch {
    // Compile below.
  }
  fs.mkdirSync(binDir, { recursive: true });
  const csc = win.join(frameworkDir(env), 'csc.exe');
  if (!fs.existsSync(csc)) throw new Error(`The C# compiler that comes with Windows was not found at ${csc}, so ${what} cannot start.`);
  const args = ['/nologo', '/target:exe', '/optimize+', `/out:${exe}`, ...refs.map((r) => `/r:${r}`), sourceFile];
  await new Promise((resolve, reject) => {
    execFile(csc, args, { windowsHide: true, timeout: 120000 }, (error, stdout) => {
      if (error) reject(new Error(`${what[0].toUpperCase()}${what.slice(1)} could not be compiled: ${String(stdout || error.message).slice(0, 400)}`));
      else resolve();
    });
  });
  fs.writeFileSync(stamp, hash, 'utf8');
  return exe;
}
