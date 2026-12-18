// kill.js — ending a command's process tree, including its orphans.
//
// taskkill /PID <pid> /T /F ends the tree of the process the command started,
// but it only reaches processes that are still children of something in the
// tree. `start /b node server.js` leaves a process whose parent cmd.exe has
// already exited, and /T never reaches it, so the orphan keeps running — and
// keeps the output pipe open — after Stop and after the time limit.
//
// So killTree does two things. First the tree kill, which is immediate and
// needs no process table. Then the process table is read, and every process
// that was a descendant of the command is killed on its own. A process keeps
// the parent it recorded when it was created, even after that parent exited,
// so the orphan's recorded parent still names the command's cmd.exe and the
// orphan is found. The sweep is fire-and-forget: if the table cannot be read,
// the tree kill stands.
//
// Windows reuses process numbers, so a number alone does not prove who a
// process is. Three rules keep strangers alive:
//
//   - The tree kill of the command's own pid happens only while the command's
//     process is still the command. The runner knows this: it watches the
//     child's "exit" event and passes { exited: true } once the child is
//     gone. With `start /b`, cmd.exe exits at once while the run goes on, and
//     by the time Stop is pressed the number can belong to another program;
//     killing it then would end that program and everything below it.
//   - The sweep only ends processes the command really started. The runner
//     snapshots the process table before it spawns and passes the table as
//     { before }; a process that was alive before the command started is not
//     its child. The snapshot is started but not waited for (the table takes
//     about a second to read), so it can list the command's own processes:
//     with { startedAt }, a process created after the command started is not
//     excluded by the snapshot.
//   - A recorded parent number can also belong to a process that started
//     later. When cmd.exe exits, Windows can give its number to a program
//     started afterwards; that program's children record the same number as
//     their parent. The sweep tells them apart by creation time: a child of
//     the command was created before the command exited, so with
//     { exitedAt } a process created after the command's process exited is
//     left alone, and the sweep does not walk through it either.

import path from 'node:path';

const win = path.win32;

// ---------------------------------------------------------------- table

// The process table as "pid,ppid" or "pid,ppid,created" lines, one per
// process. The third field is the creation time in epoch milliseconds; the
// real table carries it, and a table without it simply has no creation times.
export function parseProcessTable(text) {
  const processes = [];
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.trim().match(/^(\d+),(\d+)(?:,(\d+))?$/);
    if (!match) continue;
    const process = { pid: Number(match[1]), ppid: Number(match[2]) };
    if (match[3] !== undefined) process.created = Number(match[3]);
    processes.push(process);
  }
  return processes;
}

// Every process below pid, by the parent each one recorded. The recorded
// parent is used even when it is gone, so an orphan whose cmd.exe already
// exited is still found.
//
// `before` is the set of pids that were alive before the command started: a
// process from that set is not the command's, and the walk does not go
// through it either. A plain set of pids excludes every one of them; a table
// of processes excludes only those created before `options.startedAt`,
// because the snapshot may have been taken after the spawn and list the
// command's own processes.
//
// `options.exitedAt` is the time the command's own process exited. A process
// created after that cannot be its child — the number was reused by a program
// started later — so it is skipped, and the walk does not go through it.
// A cycle in the table cannot loop forever.
export function collectDescendants(processes, pid, before = null, options = {}) {
  const startedAt = typeof options.startedAt === 'number' ? options.startedAt : null;
  const exitedAt = typeof options.exitedAt === 'number' ? options.exitedAt : null;

  const excluded = new Set();
  if (before instanceof Set) {
    for (const value of before) excluded.add(String(value));
  } else if (Array.isArray(before)) {
    for (const entry of before) {
      if (entry !== null && typeof entry === 'object' && entry.pid !== undefined) {
        // The snapshot may list the command's own processes; those were
        // created after the command started and are not excluded.
        if (startedAt !== null && typeof entry.created === 'number' && entry.created >= startedAt) continue;
        excluded.add(String(entry.pid));
      } else {
        excluded.add(String(entry));
      }
    }
  }

  const byPid = new Map();
  const childrenOf = new Map();
  for (const process of processes) {
    byPid.set(String(process.pid), process);
    const parent = String(process.ppid);
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(process.pid);
  }

  const found = [];
  const seen = new Set([String(pid)]);
  const queue = [String(pid)];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const child of childrenOf.get(current) || []) {
      const key = String(child);
      if (seen.has(key)) continue;
      seen.add(key);
      if (excluded.has(key)) continue;
      const record = byPid.get(key);
      if (exitedAt !== null && record && typeof record.created === 'number' && record.created > exitedAt) continue;
      found.push(child);
      queue.push(key);
    }
  }
  return found;
}

// ---------------------------------------------------------------- killer

// createKiller returns killTree(pid, options): the tree kill, then a sweep of
// the process table for descendants the tree kill could not reach. spawn,
// listProcesses and taskkillPath are parameters, so the whole thing runs in
// a test.
//
// options.exited says the command's own process had already exited, so its
// pid may belong to another program by now and the tree kill is skipped; the
// sweep still finds the orphans the command left behind. options.before is
// the table of pids that were alive before the command started — or a promise
// for it, because the runner starts the snapshot without waiting — and those
// are not the command's. options.startedAt and options.exitedAt are the
// command's start and exit times, which tell the sweep which processes the
// command really started.
export function createKiller({ spawn, listProcesses, taskkillPath }) {
  function killOne(pid) {
    try {
      spawn(taskkillPath, ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } catch {
      // The process is gone.
    }
  }

  return function killTree(pid, options = {}) {
    const exited = Boolean(options && options.exited);
    if (!exited) killOne(pid);
    Promise.resolve()
      .then(async () => {
        let before = options && options.before !== undefined && options.before !== null
          ? options.before
          : null;
        if (before && typeof before.then === 'function') before = await before.catch(() => null);
        const processes = await listProcesses();
        const found = collectDescendants(processes, pid, before, {
          startedAt: options ? options.startedAt : null,
          exitedAt: options ? options.exitedAt : null,
        });
        for (const child of found) killOne(child);
      })
      .catch(() => {
        // The table could not be read; the tree kill stands.
      });
  };
}

// ---------------------------------------------------------------- real

// The PowerShell command that prints the process table as "pid,ppid,created"
// lines, the creation time in epoch milliseconds.
//
// CreationDate comes in three shapes, and the command must handle all of
// them, because one bad process must not take the whole table down:
//   - some Windows installs return it already as a System.DateTime, and
//     ToDateTime on a DateTime throws for every process (empty table);
//   - others return the DMTF string, which ToDateTime converts;
//   - a few processes (the System Idle Process) have no creation date at
//     all, and get a line without the third field.
export const PROCESS_TABLE_COMMAND =
  "Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate | "
  + "ForEach-Object { $c = $null; "
  + "if ($_.CreationDate -is [datetime]) { $c = $_.CreationDate } "
  + "elseif ($_.CreationDate) { try { $c = [Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate) } catch { $c = $null } }; "
  + "if ($c -is [datetime]) { '{0},{1},{2}' -f $_.ProcessId,$_.ParentProcessId,"
  + "[math]::Round(($c.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds) } "
  + "else { '{0},{1}' -f $_.ProcessId,$_.ParentProcessId } }";

export function powershellPath() {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return win.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

export function taskkillPath() {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return win.join(systemRoot, 'System32', 'taskkill.exe');
}

// The real killer: taskkill for the tree, then the process table read through
// PowerShell. execFile is (file, args, options, callback), as in main.js.
export function createRealKiller({ spawn, execFile }) {
  function listProcesses() {
    return new Promise((resolve, reject) => {
      execFile(
        powershellPath(),
        ['-NoProfile', '-NonInteractive', '-Command', PROCESS_TABLE_COMMAND],
        { windowsHide: true, encoding: 'utf8' },
        (error, stdout) => {
          if (error) reject(error);
          else resolve(parseProcessTable(stdout));
        },
      );
    });
  }

  const killTree = createKiller({ spawn, listProcesses, taskkillPath: taskkillPath() });
  // The runner snapshots the process table before it spawns, so the sweep
  // knows which pids were already alive and are not the command's.
  killTree.snapshot = () => listProcesses();
  return killTree;
}