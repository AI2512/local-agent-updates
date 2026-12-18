// folder-lock.js: the folder lock. Commands run at Windows' Low integrity
// level (src\helper\lowrun.cs), so Windows refuses their writes everywhere
// except the folders labelled Low: Qwen's edit folders and his private home.
//
// createFolderLock({ appDir, dataDir }) returns:
//   prepare(folderPath)  compiles the launcher once, labels the private home,
//                        labels the folder (the first time it waits, later it
//                        refreshes in the background so files moved in since
//                        get the label too) -> { ok } or { ok: false, reason }
//   wrap(spec)           the same command, started through the launcher
//   warm()               starts the launcher ahead of the first command
//   status()             { ok, reason } of the launcher and the private home (ok null: not started)
//   reconcile(paths)     takes the label off folders that are no longer edit folders
// lockFor(...) is what one run gets from it: the system prompt rule and the
// command options of the tool runner.

import fs from 'node:fs';
import path from 'node:path';
import { execFile as nodeExecFile } from 'node:child_process';
import { compileHelper } from './helper-build.js';
import { approvedCommand } from '../core/runner.js';

const win = path.win32;
export const LOWRUN_VAR = 'LOCALAGENT_LOWRUN_CMD';

export const DENIED_NOTE = 'This command ran with the folder lock: Windows lets commands change files only inside this folder. '
  + 'Anything outside it is refused with "Access is denied", global installs (npm -g, installers) included. Put what you need into the folder instead. '
  + 'If a file inside the folder is refused, it was moved in from elsewhere and kept its old permissions: '
  + 'commands can read and copy it but not change or delete it. Work on a copy, or change it with edit_file or write_file.';

export const LOCK_RULE = 'Commands run with the folder lock: Windows lets them create, change and delete files only inside this folder '
  + '(and a private temp folder). Anywhere else they fail with "Access is denied", and so do global installs such as npm -g or installers '
  + 'that write to Program Files. Install what you need into the folder: python -m venv .venv and then .venv\\Scripts\\pip install ..., '
  + 'a local npm install, or a portable download unpacked into the folder. The internet works. bash, sh and ssh from Git for Windows '
  + 'do not run under the lock; git itself and git over HTTPS do. Reading files outside the folder still works.';

// With "Run commands without asking" the person has left the work to him, often
// for the night: a question at the end would stand there until the morning.
export const AWAY_RULE = 'The person has turned on "Run commands without asking" and may be away for hours, so nobody answers questions. '
  + 'Do not stop to ask or to offer choices: decide yourself what fits the task best, write the decision in your notes and go on. '
  + 'When one way is blocked, try another, and leave a part that really cannot be done for the end. '
  + 'Finish only when everything that can be done is done and checked. Then report what is done, how you checked it, what is not done and why, and what the person should decide.';

function errorText(error, stdout, stderr) {
  return String(stderr || stdout || (error && error.message) || error).trim().slice(0, 300);
}

export function createFolderLock({ appDir, dataDir, env = process.env, execFile = nodeExecFile, compile = compileHelper }) {
  const sandboxDir = win.join(dataDir, 'sandbox');
  const home = win.join(sandboxDir, 'home');
  const labelsFile = win.join(sandboxDir, 'labels.json');
  const icaclsExe = win.join(env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
  let ready = null;
  let last = { ok: null, reason: null }; // null: not started yet
  const refreshing = new Map();
  const labeled = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(labelsFile, 'utf8'));
    for (const p of Array.isArray(list) ? list : []) if (typeof p === 'string') labeled.set(p.toLowerCase(), p);
  } catch {
    // No folder was locked yet.
  }

  function saveLabels() {
    try {
      fs.mkdirSync(sandboxDir, { recursive: true });
      fs.writeFileSync(labelsFile, JSON.stringify([...labeled.values()], null, 2), 'utf8');
    } catch {
      // The labels are set either way; the list only helps take them off later.
    }
  }

  // Labelling needs the "change owner" right. On a second drive Windows often
  // does not give a folder's own user that right, so it is granted to the
  // current user on that folder only (it stays when the label is taken off).
  let sid = null;
  function currentSid() {
    if (sid) return Promise.resolve(sid);
    return new Promise((resolve) => {
      execFile(win.join(env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 20000 }, (error, stdout) => {
        const found = !error && String(stdout).match(/S-1-[0-9-]+/);
        sid = found ? found[0] : null;
        resolve(sid);
      });
    });
  }

  async function label(target, level) {
    const first = await setLevel(target, level);
    if (first.ok || !/denied/i.test(first.reason)) return first;
    const user = await currentSid();
    if (!user) return first;
    const granted = await new Promise((resolve) => {
      execFile(icaclsExe, [target, '/grant', `*${user}:(OI)(CI)(WO)`], { windowsHide: true, timeout: 600000 },
        (error, stdout, stderr) => resolve(error ? { ok: false, reason: errorText(error, stdout, stderr) } : { ok: true }));
    });
    return granted.ok ? setLevel(target, level) : first;
  }

  function setLevel(target, level) {
    return new Promise((resolve) => {
      execFile(icaclsExe, [target, '/setintegritylevel', `(OI)(CI)${level}`], { windowsHide: true, timeout: 600000 },
        (error, stdout, stderr) => resolve(error ? { ok: false, reason: errorText(error, stdout, stderr) } : { ok: true }));
    });
  }

  async function start() {
    const exe = await compile({ sourceFile: win.join(appDir, 'src', 'helper', 'lowrun.cs'), binDir: win.join(dataDir, 'bin'), name: 'lowrun', what: 'the folder lock', env });
    for (const dir of ['temp', 'npm-cache', 'pip-cache']) fs.mkdirSync(win.join(home, dir), { recursive: true });
    const homeLabel = await label(home, 'low');
    if (!homeLabel.ok) throw new Error(`Its private folder could not be labelled: ${homeLabel.reason}`);
    return exe;
  }

  function ensure() {
    if (!ready) {
      ready = start().then((exe) => {
        last = { ok: true, exe };
        return last;
      }, (err) => {
        ready = null; // The next run tries again.
        last = { ok: false, reason: `The folder lock could not start: ${err && err.message ? err.message : err}` };
        return last;
      });
    }
    return ready;
  }

  function refresh(folderPath) {
    const key = folderPath.toLowerCase();
    if (refreshing.has(key)) return;
    refreshing.set(key, label(folderPath, 'low').finally(() => refreshing.delete(key)));
  }

  async function prepare(folderPath) {
    const base = await ensure();
    if (!base.ok) return { ok: false, reason: base.reason };
    const key = folderPath.toLowerCase();
    if (labeled.has(key)) {
      refresh(folderPath);
      return { ok: true };
    }
    const result = await label(folderPath, 'low');
    if (!result.ok) return { ok: false, reason: `The folder could not be locked: ${result.reason}` };
    labeled.set(key, folderPath);
    saveLabels();
    return { ok: true };
  }

  // The launcher gets the whole command line in one variable, so nothing is
  // re-quoted; caches and temp files go to the private home.
  function wrap(spec) {
    const vars = {};
    const replaced = new Set(['temp', 'tmp', 'npm_config_cache', 'pip_cache_dir']);
    for (const [key, value] of Object.entries(spec.env || {})) if (!replaced.has(key.toLowerCase())) vars[key] = value;
    Object.assign(vars, {
      TEMP: win.join(home, 'temp'),
      TMP: win.join(home, 'temp'),
      npm_config_cache: win.join(home, 'npm-cache'),
      PIP_CACHE_DIR: win.join(home, 'pip-cache'),
      [LOWRUN_VAR]: `"${spec.exe}" ${(spec.args || []).join(' ')}`,
    });
    return { exe: last.exe, args: [], env: vars, cwd: spec.cwd, verbatim: true, deniedNote: DENIED_NOTE };
  }

  async function reconcile(editPaths) {
    const keep = new Set((editPaths || []).map((p) => String(p).toLowerCase()));
    const gone = [...labeled.entries()].filter(([key]) => !keep.has(key));
    if (gone.length === 0) return;
    for (const [key] of gone) labeled.delete(key);
    saveLabels();
    for (const [, folderPath] of gone) {
      if (fs.existsSync(folderPath)) await label(folderPath, 'medium');
    }
  }

  return { prepare, wrap, reconcile, warm: () => ensure(), status: () => ({ ok: last.ok, reason: last.ok === false ? last.reason : null }), home };
}

// What one run gets: the rule for the system prompt, the tool runner's
// command options and noStepLimit: with "Run commands without asking" on and
// the lock working, the run has no 60-step limit. It is asked at every step,
// so turning the switch off brings the limit back. Without a lock (tests),
// commands behave as before.
export async function lockFor({ folderLock, folder, taskId, approvals, getPreferences, baseEnv }) {
  let state = { ok: false, reason: null };
  if (folderLock && folder.access === 'edit') {
    try {
      state = await folderLock.prepare(folder.path);
    } catch (err) {
      state = { ok: false, reason: `The folder lock could not start: ${err && err.message ? err.message : err}` };
    }
  }
  const noAsking = () => state.ok && (getPreferences() || {}).commandsWithoutAsking === true;
  return {
    rule: state.ok ? `${LOCK_RULE}${noAsking() ? `\n\n${AWAY_RULE}` : ''}` : '',
    noStepLimit: noAsking,
    options: {
      allowsCommands: () => approvals.allowsCommands(taskId) || noAsking(),
      lockedCommand: state.ok ? (command) => folderLock.wrap(approvedCommand({ command, cwd: folder.path, baseEnv })) : null,
      lockReason: state.ok ? null : state.reason,
    },
  };
}
