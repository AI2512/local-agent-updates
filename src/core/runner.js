// runner.js — runs a command, limits it, stops it.
//
// createRunner takes the things the locked process cannot provide itself:
// spawn, killTree, makeTempDir and removeTempDir. run() replaces the literal
// <tmp> marker with a fresh temporary folder, collects the output as UTF-8
// (decoding each stream on its own, so a character split across chunks is
// still right), keeps only the head and the tail in memory, stops the process
// tree after the time limit or on the signal, and cuts the text down to what
// the model may receive.
//
// Windows reuses process numbers, so the kill has to know whether the
// command's own process is still the command. The runner watches the child's
// "exit" event: with `start /b`, cmd.exe exits at once while the run goes on,
// and by the time Stop is pressed the number can belong to another program.
// Once the child has exited, killTree is told { exited: true } and only
// sweeps the process table for the orphans the command really left behind.
// Before the spawn, the runner starts a snapshot of the process table when
// the killer offers one and passes it as { before }, so the sweep does not
// end a process that existed before the command. The snapshot is started but
// not waited for: reading the table takes about a second, and every command
// would otherwise start a second later. The killer waits for it when it needs
// it, and with { startedAt } and { exitedAt } the sweep can tell which
// processes the command really started even if the snapshot is late.

import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const win = path.win32;

const DEFAULT_TIMEOUT_MS = 120000;
const KEEP_HEAD = 3000;
const KEEP_TAIL = 5000;
const MAX_TEXT = KEEP_HEAD + KEEP_TAIL;
// A command can leave a process behind that still holds its output — a
// `start /b` helper, a build tool's worker — so "close" may never fire after
// the kill. The tree gets this long to let go before the run goes on without
// it.
const GRACE_MS = 3000;

const ACCESS_DENIED_NOTE =
  'This ran in locked mode, which blocks writing to the project, the network and other programs.';

// At most 8,000 characters reach the model: the first 3,000 and the last
// 5,000, with a line between them saying how much was cut.
export function cutOutput(text) {
  if (typeof text !== 'string' || text.length <= MAX_TEXT) return text;
  const cut = text.length - MAX_TEXT;
  return `${text.slice(0, KEEP_HEAD)}\n... ${cut} characters cut ...\n${text.slice(-KEEP_TAIL)}`;
}

// The command an approved card runs: cmd.exe with the full command in one
// quoted argument, run verbatim so cmd.exe does not re-quote it.
export function approvedCommand({ command, cwd, baseEnv }) {
  const systemRoot = baseEnv.SystemRoot || 'C:\\Windows';
  return {
    exe: win.join(systemRoot, 'System32', 'cmd.exe'),
    args: ['/d', '/s', '/c', `"chcp 65001>nul & ${command}"`],
    env: { ...baseEnv, PYTHONUTF8: '1' },
    cwd,
    verbatim: true,
  };
}

function replaceTmp(value, tmp) {
  if (typeof value === 'string') return value.split('<tmp>').join(tmp);
  return value;
}

// Keeps only the first KEEP_HEAD and the last KEEP_TAIL characters, so a
// program that prints 700 MB does not fill memory. result() rebuilds the
// whole text when it fits, or the cut shape with the right count.
function OutputBuffer() {
  let head = '';
  let tail = '';
  let total = 0;
  return {
    add(text) {
      total += text.length;
      if (head.length < KEEP_HEAD) head += text.slice(0, KEEP_HEAD - head.length);
      tail = (tail + text).slice(-KEEP_TAIL);
    },
    result() {
      if (total <= MAX_TEXT) {
        // head and tail overlap or touch; join them without repeating.
        const tailStart = Math.max(0, total - KEEP_TAIL);
        return head + tail.slice(Math.max(0, KEEP_HEAD - tailStart));
      }
      return `${head}\n... ${total - MAX_TEXT} characters cut ...\n${tail}`;
    },
  };
}

export function createRunner({ spawn, killTree, makeTempDir, removeTempDir }) {
  return {
    async run({ exe, args, env, cwd, verbatim = false, timeoutMs = DEFAULT_TIMEOUT_MS, graceMs = GRACE_MS, onOutput, signal, deniedNote = null }) {
      // A signal that is already aborted means nothing was asked for.
      if (signal && signal.aborted) {
        return { ok: false, exitCode: null, text: '', timedOut: false, stopped: true };
      }

      let list = Array.isArray(args) ? args.slice() : [];
      let vars = env && typeof env === 'object' ? { ...env } : {};

      // A fresh temporary folder for every locked run, deleted afterwards.
      // <tmp> is a marker only in commands classifyCommand and syntaxCommand
      // built; an approved command runs exactly as shown, so it is never
      // touched even if the person's command happens to contain <tmp>.
      const needsTmp = !verbatim &&
        (list.some((arg) => typeof arg === 'string' && arg.includes('<tmp>')) ||
        Object.values(vars).some((value) => typeof value === 'string' && value.includes('<tmp>')));
      let tmp = null;
      if (needsTmp) {
        tmp = await makeTempDir();
        list = list.map((arg) => replaceTmp(arg, tmp));
        for (const key of Object.keys(vars)) vars[key] = replaceTmp(vars[key], tmp);
        // Stop may have been pressed while the folder was being made.
        if (signal && signal.aborted) {
          try {
            await removeTempDir(tmp);
          } catch {
            // The folder is gone with the app; the stop still counts.
          }
          return { ok: false, exitCode: null, text: '', timedOut: false, stopped: true };
        }
      }

      // The pids that were alive before the command starts, so the sweep in
      // killTree does not end a process that existed before the command. The
      // killer offers a snapshot only in the real app; a plain killTree in a
      // test has none, and the sweep then works from the recorded parents.
      // The snapshot is started but not waited for: the table takes about a
      // second to read, and every command would otherwise start a second
      // later. The killer waits for it when it needs it, and processes
      // created after startedAt are the command's own even if the slow
      // snapshot lists them.
      let beforeTable = null;
      if (typeof killTree.snapshot === 'function') {
        try {
          beforeTable = Promise.resolve(killTree.snapshot()).catch(() => null);
        } catch {
          // The snapshot could not even be started; the sweep works without it.
          beforeTable = null;
        }
      }

      let child = null;
      let spawnError = null;
      let timedOut = false;
      let stopped = false;
      let childExited = false;
      let childExitedAt = null;
      const startedAt = Date.now();

      // After the kill, the tree gets a few seconds to let go of the output.
      // A process whose parent has already exited can still hold the pipes
      // open, and then "close" never fires; the run goes on without it.
      let graceTimer = null;
      let graceFired = false;
      let graceDone = null;
      const grace = new Promise((resolve) => { graceDone = resolve; });
      let killed = false;
      const kill = () => {
        if (child && child.pid !== undefined) {
          // Once the child has exited its number may belong to another
          // program, so the tree kill is skipped and only the sweep runs.
          // startedAt and exitedAt tell the sweep which processes the
          // command really started, so a program that reused the number
          // after the exit keeps its own children.
          killTree(child.pid, {
            exited: childExited,
            before: beforeTable,
            startedAt,
            exitedAt: childExited ? childExitedAt : null,
          });
          if (!killed) {
            killed = true;
            graceTimer = setTimeout(() => {
              graceFired = true;
              if (child && child.stdout && typeof child.stdout.destroy === 'function') child.stdout.destroy();
              if (child && child.stderr && typeof child.stderr.destroy === 'function') child.stderr.destroy();
              graceDone();
            }, graceMs);
          }
        }
      };
      let onAbort = null;
      if (signal) {
        onAbort = () => {
          stopped = true;
          kill();
        };
        signal.addEventListener('abort', onAbort);
      }

      try {
        child = spawn(exe, list, {
          cwd,
          env: vars,
          windowsVerbatimArguments: verbatim,
          windowsHide: true,
        });
      } catch (err) {
        if (onAbort) signal.removeEventListener('abort', onAbort);
        if (tmp) {
          try {
            await removeTempDir(tmp);
          } catch {
            // The folder is gone with the app; the error matters more.
          }
        }
        const what = err && err.message ? err.message : String(err);
        return { ok: false, exitCode: null, text: what, timedOut: false, stopped: false };
      }

      const buffer = OutputBuffer();
      // Each stream gets its own decoder, so a character split across two
      // chunks of the same stream is still decoded correctly.
      const makeOnData = (decoder) => (chunk) => {
        const piece = typeof chunk === 'string' ? chunk : decoder.write(chunk);
        if (piece.length === 0) return;
        buffer.add(piece);
        if (typeof onOutput === 'function') onOutput(piece);
      };
      if (child.stdout) child.stdout.on('data', makeOnData(new StringDecoder('utf8')));
      if (child.stderr) child.stderr.on('data', makeOnData(new StringDecoder('utf8')));
      // The "exit" event fires when the process itself is gone, even while a
      // process it left behind still holds the output pipes. From then on the
      // child's number may belong to another program, and its children were
      // all created before this moment.
      child.on('exit', () => {
        childExited = true;
        childExitedAt = Date.now();
      });

      const closed = new Promise((resolve) => {
        let settled = false;
        const done = (code) => {
          if (!settled) {
            settled = true;
            resolve(code);
          }
        };
        child.on('close', done);
        // A program that does not exist emits "error" (ENOENT); close may or
        // may not follow, so the error settles the run itself.
        child.on('error', (err) => {
          spawnError = err;
          done(null);
        });
      });

      let timer = null;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          kill();
        }, timeoutMs);
      }

      const exitCode = await Promise.race([closed, grace]);
      if (timer) clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      if (tmp) {
        try {
          await removeTempDir(tmp);
        } catch {
          // The command's output matters more than the folder.
        }
      }

      let text = buffer.result();
      if (spawnError) {
        text = spawnError && spawnError.message ? spawnError.message : String(spawnError);
      } else if (!timedOut && !stopped && exitCode !== 0 && text.includes('ERR_ACCESS_DENIED')) {
        text += `\n\n${ACCESS_DENIED_NOTE}`;
      } else if (deniedNote && /Access is denied|Access to the path .* is denied|EACCES|EPERM|PermissionError/i.test(text)) {
        // A command under the folder lock tried to write outside the folder.
        text += `\n\n${deniedNote}`;
      }

      // When the grace period won the race, "close" never came: the run ends
      // with the output it collected.
      const code = spawnError || exitCode === undefined ? null : exitCode;
      return {
        ok: !spawnError && code === 0,
        exitCode: code,
        text,
        timedOut,
        stopped,
      };
    },
  };
}