// command-gates.js — the gates a command must pass to run by itself.
//
// The git conditions (a real .git folder, no forbidden files, a config with
// only allowed keys), the hardened git environment, the link scan that gates
// every automatic run and the real git config key reader. classifyCommand in
// commands.js asks these questions; this file answers them.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;

const MAX_SCAN_ENTRIES = 50000;
const MAX_SCAN_MS = 3000;

// The four git subcommands and the hardened arguments each one gets.
const GIT_SUBCOMMANDS = {
  status: ['status', '--short', '--branch', '--ignore-submodules=all'],
  diff: ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'],
  'diff --staged': ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--staged'],
  log: ['log', '--oneline', '--no-show-signature', '-n', '20'],
};

// Git config keys that cannot start another program, ignoring case.
const ALLOWED_GIT_KEYS = new Set([
  'core.repositoryformatversion',
  'core.filemode',
  'core.bare',
  'core.logallrefupdates',
  'core.symlinks',
  'core.ignorecase',
  'user.name',
  'user.email',
  'extensions.worktreeconfig',
]);

// Files in .git that can point git at another folder.
const FORBIDDEN_GIT_FILES = ['commondir', 'config.worktree', win.join('objects', 'info', 'alternates')];

function allowedGitKey(key) {
  const lower = String(key).toLowerCase();
  if (ALLOWED_GIT_KEYS.has(lower)) return true;
  if (lower.startsWith('branch.') && lower.length > 'branch.'.length) return true;
  // A remote's name may itself contain dots, so the name is ".+".
  return /^remote\..+\.url$/.test(lower) || /^remote\..+\.fetch$/.test(lower);
}

export function matchGitForm(tokens) {
  if (tokens[0] !== 'git') return null;
  const key = tokens.slice(1).join(' ');
  // hasOwnProperty, so "git constructor", "git __proto__" and "git toString"
  // do not find something on Object.prototype.
  if (!Object.prototype.hasOwnProperty.call(GIT_SUBCOMMANDS, key)) return null;
  return { kind: 'git', sub: GIT_SUBCOMMANDS[key] };
}

async function isRealFolder(p) {
  try {
    const stat = await fs.lstat(p);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

// The git conditions: a real .git folder, no forbidden files in it, and a
// config that holds only allowed keys.
export async function checkGit(root, readGitKeys) {
  const gitDir = win.join(root, '.git');
  if (!(await isRealFolder(gitDir))) {
    return { ok: false, why: `The folder ${root} has no real .git folder, so git commands cannot run by themselves.` };
  }
  for (const rel of FORBIDDEN_GIT_FILES) {
    if (await exists(win.join(gitDir, rel))) {
      return {
        ok: false,
        why: `The .git folder holds ${rel}, which can point git at another folder, so git commands must be approved.`,
      };
    }
  }
  let keys;
  try {
    keys = await readGitKeys(root);
  } catch (err) {
    const what = err && err.message ? err.message : String(err);
    return { ok: false, why: `The git config of ${root} could not be read: ${what}` };
  }
  if (!Array.isArray(keys)) {
    return { ok: false, why: 'The git config did not return a list of keys, so git commands must be approved.' };
  }
  for (const key of keys) {
    if (typeof key !== 'string' || !allowedGitKey(key)) {
      return {
        ok: false,
        why: `The git config holds the key "${key}", which is not on the allowed list, so git commands must be approved.`,
      };
    }
  }
  return { ok: true };
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

// The environment of a hardened git run: the normal one without any variable
// whose name starts with GIT_, plus GIT_OPTIONAL_LOCKS=0.
export function gitEnv(baseEnv) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (!/^git_/i.test(key)) env[key] = value;
  }
  env.GIT_OPTIONAL_LOCKS = '0';
  return env;
}

// Walk the root and report the first link or junction. The scan gives up
// after maxEntries entries or maxMs milliseconds, and then the command asks
// instead of running by itself.
export async function scanForLinks(root, { maxEntries = MAX_SCAN_ENTRIES, maxMs = MAX_SCAN_MS, now = Date.now } = {}) {
  const start = now();
  let count = 0;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      // A folder that cannot be read is not known to be clean, not even when
      // it does not exist.
      return { clean: false, why: `The folder ${dir} could not be scanned: ${err && err.message ? err.message : err}` };
    }
    for (const entry of entries) {
      count++;
      if (count > maxEntries) {
        return { clean: false, why: `The scan of ${root} found more than ${maxEntries} entries, so it cannot tell whether the folder holds links.` };
      }
      if (now() - start > maxMs) {
        return { clean: false, why: `The scan of ${root} took longer than ${maxMs} ms, so it cannot tell whether the folder holds links.` };
      }
      const full = win.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        return { clean: false, why: `The folder ${root} holds the link or junction ${full}, so safe commands must be approved.` };
      }
      if (entry.isDirectory()) stack.push(full);
    }
  }
  return { clean: true };
}

// The real readGitKeys: git config --file <root>\.git\config --list --name-only.
// Resolves to a list of key names and throws on any problem, which means ask.
// execFile is Node's own with a callback: execFile(file, args, options, cb),
// but a promise-style execFile (promisified, ignoring the callback) works too.
export function createGitKeyReader({ gitPath, execFile, baseEnv }) {
  return async function readGitKeys(root) {
    const file = win.join(root, '.git', 'config');
    const args = ['config', '--file', file, '--list', '--name-only'];
    const opts = { env: baseEnv, windowsHide: true };

    const stdout = await new Promise((resolve, reject) => {
      const result = execFile(gitPath, args, opts, (err, out) => {
        if (err) reject(err);
        else resolve(out);
      });
      // Callback-style execFile returns a ChildProcess; a promise-style one
      // returns a thenable and never calls the callback.
      if (result && typeof result.then === 'function') {
        result.then(
          (value) => resolve(typeof value === 'string' ? value : value && value.stdout),
          (err) => reject(err instanceof Error ? err : new Error(String(err))),
        );
      }
    });

    if (typeof stdout !== 'string') {
      throw new Error('git config did not return any text.');
    }
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  };
}