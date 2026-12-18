// desktop.js — starts and talks to the computer-use helper (src\helper\desktop.cs).
//
// The helper is compiled on this PC the first time it is needed
// (helper-build.js), into dataDir\bin\desktop-helper.exe.
// request(op, args) sends one JSON line and resolves with the answer.

import path from 'node:path';
import { spawn } from 'node:child_process';
import { compileHelper, frameworkDir } from '../helper-build.js';

const win = path.win32;
const REQUEST_MS = 20000;

export function createDesktop({ sourceFile, binDir, env = process.env }) {
  let child = null;
  let buffer = '';
  let nextId = 1;
  const pending = new Map();

  function compile() {
    const fw = frameworkDir(env);
    const refs = ['System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll',
      win.join(fw, 'WPF', 'UIAutomationClient.dll'), win.join(fw, 'WPF', 'UIAutomationTypes.dll'), win.join(fw, 'WPF', 'WindowsBase.dll')];
    return compileHelper({ sourceFile, binDir, name: 'desktop-helper', refs, what: 'the computer-use helper', env });
  }

  function fail(reason) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }

  async function start() {
    if (child) return;
    const exe = await compile();
    if (child) return;
    const proc = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        let msg = null;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        const entry = pending.get(msg.id);
        if (!entry) continue;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg);
        else entry.reject(new Error(msg.error || 'The computer-use helper could not do that.'));
      }
    });
    proc.on('exit', () => {
      if (child === proc) child = null;
      buffer = '';
      fail('The computer-use helper stopped.');
    });
    proc.on('error', () => {
      if (child === proc) child = null;
    });
  }

  async function request(op, args = {}) {
    await start();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`The computer-use helper did not answer "${op}" in time.`));
      }, REQUEST_MS);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, op, ...args })}\n`);
    });
  }

  function stop() {
    if (child) {
      try {
        child.kill();
      } catch {
        // Gone already.
      }
    }
    child = null;
    fail('The computer-use helper was stopped.');
  }

  return { request, stop, compile };
}
