// blocked.js — what full access mode never reads.
//
// Full access lets the read tools take any path on the PC. A short list stays
// closed even then: Windows itself, browser data (passwords, cookies),
// keys and logins, the Windows credential stores, other apps' secrets, and
// Nekuro's own data. Files are also blocked by name anywhere: .env files,
// password databases, key and certificate files, wallets, NTUSER.DAT.
//
// The check runs on the real location (links, junctions and short names
// already followed), and every blocked folder is also known by its own real
// location, so a link or an 8.3 name cannot get around it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { winLower } from './paths.js';

const win = path.win32;

// Blocked by file or folder name, anywhere in a path.
const NAME_RULES = [
  { label: 'a .env file', test: (n) => n === '.env' || n.startsWith('.env.') },
  { label: 'a password database', test: (n) => /\.(kdbx|kdb)$/.test(n) },
  { label: 'a key or certificate file', test: (n) => /\.(pem|key|pfx|p12|ppk)$/.test(n) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(n) },
  { label: 'a wallet file', test: (n) => n === 'wallet.dat' },
  { label: 'a Windows account file', test: (n) => n.startsWith('ntuser.dat') },
];

// Blocked when it is the first folder below a drive root.
const DRIVE_TOP = ['$recycle.bin', 'system volume information'];

// The blocked folders, each with the reason shown to the model.
export function blockedFolders({ env = process.env, homeDir, appDir = null, dataDir = null, nodeDir = null }) {
  const list = [];
  const add = (p, label) => {
    if (typeof p === 'string' && p !== '') list.push({ path: win.resolve(p), label });
  };
  const roaming = env.APPDATA || win.join(homeDir, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || win.join(homeDir, 'AppData', 'Local');

  add(env.SystemRoot || env.windir || 'C:\\Windows', 'Windows system files');

  const browsers = [
    [local, 'Google', 'Chrome', 'User Data'],
    [local, 'Microsoft', 'Edge', 'User Data'],
    [local, 'Vivaldi', 'User Data'],
    [local, 'BraveSoftware'],
    [roaming, 'Opera Software'],
    [roaming, 'Mozilla', 'Firefox'],
    [local, 'Mozilla'],
    [local, 'Yandex'],
    [local, 'Chromium'],
  ];
  for (const parts of browsers) add(win.join(...parts), 'browser data');

  for (const name of ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.git-credentials',
    '.npmrc', '.yarnrc', '.pypirc', '.netrc', '_netrc', win.join('.config', 'gh')]) {
    add(win.join(homeDir, name), 'keys and logins');
  }
  add(win.join(roaming, 'GitHub CLI'), 'keys and logins');

  for (const name of ['Credentials', 'Protect', 'Crypto', 'Vault']) add(win.join(roaming, 'Microsoft', name), 'Windows credentials');
  for (const name of ['Credentials', 'Vault']) add(win.join(local, 'Microsoft', name), 'Windows credentials');

  add(win.join(roaming, 'Telegram Desktop'), 'Telegram data');
  add(win.join(roaming, 'Claude'), 'Claude data');
  add(win.join(local, 'Claude-Data'), 'Claude data');
  add(win.join(homeDir, '.claude'), 'Claude data');
  for (const name of ['Exodus', 'Electrum', 'atomic', 'Ledger Live', 'Bitcoin', 'Ethereum']) {
    add(win.join(roaming, name), 'a crypto wallet');
  }

  add(appDir, "Nekuro's own files");
  add(dataDir, "Nekuro's own data");
  add(nodeDir, "Nekuro's own files");
  return { folders: list, packages: win.join(local, 'Packages') };
}

function isInsideLower(parentLower, childLower) {
  if (childLower === parentLower) return true;
  const prefix = parentLower.endsWith('\\') ? parentLower : `${parentLower}\\`;
  return childLower.startsWith(prefix);
}

// The guard full access mode reads through.
// check(realPath) -> the reason label, or null when the path may be read.
export async function createReadGuard(options, { realpath = (p) => fs.realpath(p) } = {}) {
  const { folders, packages } = blockedFolders(options);
  const known = [];
  for (const folder of folders) {
    known.push({ lower: winLower(folder.path), label: folder.label });
    let real = null;
    try {
      real = await realpath(folder.path);
    } catch {
      real = null;
    }
    if (real && winLower(real) !== winLower(folder.path)) known.push({ lower: winLower(real), label: folder.label });
  }
  const packagesLower = winLower(packages);

  function check(absPath) {
    if (typeof absPath !== 'string' || absPath === '') return null;
    const full = win.resolve(absPath);
    const lower = winLower(full);
    for (const folder of known) {
      if (isInsideLower(folder.lower, lower)) return folder.label;
    }
    const parsed = win.parse(full);
    // Names are matched in plain lower case (winLower folds to an NTFS form,
    // not to lower case); the rules only use ASCII letters.
    const parts = full.slice(parsed.root.length).split(/[\\/]/).filter(Boolean).map((p) => p.toLowerCase());
    if (parts.length > 0 && DRIVE_TOP.includes(parts[0])) return 'Windows system files';
    for (const part of parts) {
      for (const rule of NAME_RULES) {
        if (rule.test(part)) return rule.label;
      }
    }
    // The Arc browser keeps its data in a Store package folder.
    if (isInsideLower(packagesLower, lower)) {
      const below = full.slice(packagesLower.length).split('\\').filter(Boolean).map((p) => p.toLowerCase());
      if (below.length > 0 && below[0].startsWith('thebrowsercompany.arc')) return 'browser data';
    }
    return null;
  }

  return {
    check,
    // For walks: should this entry be left out?
    skipEntry: (absPath) => check(absPath) !== null,
  };
}
