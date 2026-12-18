// tunnel.js — runs a cloudflared quick tunnel to the remote server and reports
// its public address (https://*.trycloudflare.com, a new one each start).
// If cloudflared stops, it is started again after a pause, while remote
// control is on. Only outgoing connections: no firewall rule is needed.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const win = path.win32;
const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const PAUSES = [5000, 15000, 60000];

export function findCloudflared(env = process.env) {
  const candidates = [
    env['ProgramFiles(x86)'] && win.join(env['ProgramFiles(x86)'], 'cloudflared', 'cloudflared.exe'),
    env.ProgramFiles && win.join(env.ProgramFiles, 'cloudflared', 'cloudflared.exe'),
    env.LOCALAPPDATA && win.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  for (const dir of String(env.PATH || env.Path || '').split(';')) {
    const p = dir && win.join(dir, 'cloudflared.exe');
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

export function createTunnel({ port, exe = findCloudflared(), onUrl = () => {}, onStatus = () => {} }) {
  let child = null;
  let wanted = false;
  let url = null;
  let failures = 0;
  let timer = null;

  function launch() {
    if (!wanted || child) return;
    if (!exe) {
      onStatus('cloudflared was not found. Install it from Cloudflare, then turn remote control off and on.');
      return;
    }
    onStatus('Starting the tunnel…');
    const proc = spawn(exe, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child = proc;
    let seen = '';
    const read = (chunk) => {
      if (url && seen.length > 20000) return;
      seen += chunk.toString('utf8');
      const m = URL_PATTERN.exec(seen);
      if (m && m[0] !== url) {
        url = m[0];
        failures = 0;
        onStatus(`On: ${url}`);
        onUrl(url);
      }
    };
    proc.stdout.on('data', read);
    proc.stderr.on('data', read);
    proc.on('exit', () => {
      if (child === proc) child = null;
      if (!wanted) return;
      url = null;
      onUrl(null);
      const pause = PAUSES[Math.min(failures, PAUSES.length - 1)];
      failures += 1;
      onStatus(`The tunnel stopped; starting it again in ${Math.round(pause / 1000)} s.`);
      timer = setTimeout(launch, pause);
    });
    proc.on('error', (err) => {
      onStatus(`cloudflared could not start: ${err.message}`);
    });
  }

  return {
    start() {
      wanted = true;
      launch();
    },
    stop() {
      wanted = false;
      if (timer) clearTimeout(timer);
      timer = null;
      if (child) {
        try {
          child.kill();
        } catch {
          // Gone already.
        }
      }
      child = null;
      if (url) {
        url = null;
        onUrl(null);
      }
      onStatus('Off');
    },
    url: () => url,
  };
}
