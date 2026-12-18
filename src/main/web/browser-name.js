// browser-name.js — what the person's own browser is called, so the app never
// says "Vivaldi" to someone who uses Chrome.
//
// The surest answer comes from the program at the other end of the extension's
// connection. It is remembered. Before the first connection the default browser
// of Windows is the best guess. null means: not known, or it cannot run the
// extension (Firefox); the app then just says "my browser".

import fs from 'node:fs';
import path from 'node:path';

const win = path.win32;

// The extension runs in browsers made from Chromium. `page` is where each shows its extensions.
const BROWSERS = [
  { name: 'Chrome', exe: 'chrome', progId: /^ChromeHTML/i, page: 'chrome://extensions' },
  { name: 'Edge', exe: 'msedge', progId: /^(MSEdge|AppXq0fevzme2pys62n3e0fbqa7peapykr8v)/i, page: 'edge://extensions' },
  { name: 'Vivaldi', exe: 'vivaldi', progId: /^Vivaldi/i, page: 'vivaldi://extensions' },
  { name: 'Brave', exe: 'brave', progId: /^Brave/i, page: 'brave://extensions' },
  { name: 'Opera', exe: 'opera', progId: /^Opera/i, page: 'opera://extensions' },
  { name: 'Yandex Browser', exe: 'browser', progId: /^Yandex/i, page: 'browser://extensions' },
  { name: 'Arc', exe: 'arc', progId: /^Arc/i, page: 'arc://extensions' },
  { name: 'Chromium', exe: 'chromium', progId: /^Chromium/i, page: 'chrome://extensions' },
];

const of = (b) => (b ? { name: b.name, page: b.page } : null);
export const browserOfProgram = (file) => of(BROWSERS.find((b) => b.exe === win.basename(String(file || '')).toLowerCase().replace(/\.exe$/, '')));
export const browserOfProgId = (id) => of(BROWSERS.find((b) => b.progId.test(String(id || ''))));

// The process number at the other end of a connection, from "netstat -ano -p TCP".
export function ownerOf(netstat, fromPort, toPort) {
  for (const line of String(netstat).split('\n')) {
    const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+:(\d+)\s+\S+\s+(\d+)$/);
    if (m && Number(m[1]) === fromPort && Number(m[2]) === toPort) return Number(m[3]);
  }
  return null;
}

const HTTPS_CHOICE = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice';

export function createBrowserName({ dataDir, execFile, systemDir = win.join(process.env.SystemRoot || 'C:\\Windows', 'System32') }) {
  const file = win.join(dataDir, 'extension-browser.txt');
  let standard = null;
  let seen = null;
  try {
    const name = fs.readFileSync(file, 'utf8').trim();
    seen = of(BROWSERS.find((b) => b.name === name));
  } catch {
    // Nothing has connected yet.
  }

  const ask = (exe, args) => new Promise((resolve) => {
    execFile(win.join(systemDir, exe), args, { windowsHide: true, timeout: 10000, maxBuffer: 1 << 24 }, (err, out) => resolve(err ? '' : String(out)));
  });

  return {
    get: () => seen || standard,
    // The default browser of Windows.
    async look() {
      const out = await ask('reg.exe', ['query', HTTPS_CHOICE, '/v', 'ProgId']);
      const m = out.match(/ProgId\s+REG_SZ\s+(\S+)/);
      standard = browserOfProgId(m && m[1]);
      return standard;
    },
    // The extension connected from this port.
    async connected(fromPort, toPort) {
      const pid = ownerOf(await ask('netstat.exe', ['-ano', '-p', 'TCP']), fromPort, toPort);
      if (pid === null) return null;
      const out = await ask('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
      const m = out.match(/^"([^"]+)"/m);
      const found = browserOfProgram(m && m[1]);
      if (!found) return null;
      seen = found;
      try {
        fs.writeFileSync(file, `${found.name}\n`, 'utf8');
      } catch {
        // It is found again at the next connection.
      }
      return found;
    },
  };
}
