import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseProcessTable,
  collectDescendants,
  createKiller,
  createRealKiller,
  PROCESS_TABLE_COMMAND,
} from '../src/main/kill.js';

// ---------------------------------------------------------------- table

test('parseProcessTable: "pid,ppid" lines, garbage skipped', () => {
  const table = parseProcessTable('100,1\r\n200,100\r\n\r\nnot a line\r\n300,1\n');
  assert.deepEqual(table, [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 1 },
  ]);
  assert.equal(parseProcessTable('').length, 0);
});

test('collectDescendants: direct children and deeper descendants', () => {
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 200 },
    { pid: 400, ppid: 1 },
  ];
  const found = collectDescendants(table, 100);
  assert.deepEqual(found.sort((a, b) => a - b), [200, 300]);
  // A process with no children finds nothing.
  assert.deepEqual(collectDescendants(table, 400), []);
});

test('collectDescendants: an orphan whose parent already exited is found', () => {
  // `start /b node -e "setInterval(()=>{},1000)"`: cmd.exe (100) started node
  // (200) and exited. The table no longer lists 100, but node still recorded
  // 100 as its parent, so the sweep finds it.
  const table = [
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 1 },
  ];
  const found = collectDescendants(table, 100);
  assert.deepEqual(found, [200]);
});

test('collectDescendants: a cycle in the table does not loop', () => {
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 100, ppid: 200 },
  ];
  const found = collectDescendants(table, 100);
  assert.deepEqual(found.sort((a, b) => a - b), [200]);
});

// ---------------------------------------------------------------- killer

function fakeSpawn() {
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    return { pid: 999 };
  };
  return { spawn, calls };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('createKiller: the tree kill first, then the orphans from the table', async () => {
  const { spawn, calls } = fakeSpawn();
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 200 },
    { pid: 400, ppid: 1 },
  ];
  let listed = 0;
  const killer = createKiller({
    spawn,
    listProcesses: async () => { listed++; return table; },
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100);
  // The tree kill is immediate, before the table is read.
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['/PID', '100', '/T', '/F']);

  await tick();
  assert.equal(listed, 1);
  // The command and its descendants are killed; the unrelated 400 is not.
  const killed = calls.slice(1).map((call) => call.args[1]);
  assert.deepEqual(killed.sort((a, b) => a - b), ['200', '300']);
  for (const call of calls.slice(1)) {
    assert.equal(call.file, 'C:\\Windows\\System32\\taskkill.exe');
    assert.deepEqual(call.args.slice(2), ['/T', '/F']);
  }
});

test('createKiller: the orphan of an exited cmd.exe is killed', async () => {
  const { spawn, calls } = fakeSpawn();
  // cmd.exe (100) is gone from the table; node (200) still records it.
  const table = [
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 1 },
  ];
  const killer = createKiller({
    spawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100);
  await tick();
  const killed = calls.map((call) => call.args[1]);
  assert.ok(killed.includes('100'), 'the command itself');
  assert.ok(killed.includes('200'), 'the orphan');
  assert.ok(!killed.includes('300'), 'the unrelated process');
});

test('createKiller: a table that cannot be read leaves the tree kill', async () => {
  const { spawn, calls } = fakeSpawn();
  const killer = createKiller({
    spawn,
    listProcesses: async () => { throw new Error('EPERM'); },
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100);
  await tick();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['/PID', '100', '/T', '/F']);
});

// ---------------------------------------------------------------- real

test('createRealKiller: reads the table through execFile and kills the orphans', async () => {
  const { spawn, calls } = fakeSpawn();
  const execCalls = [];
  const execFile = (file, args, options, cb) => {
    execCalls.push({ file, args, options });
    cb(null, '100,1\r\n200,100\r\n300,1\r\n');
  };

  const killer = createRealKiller({ spawn, execFile });
  killer(100);
  await tick();

  assert.equal(execCalls.length, 1);
  assert.match(execCalls[0].file, /powershell\.exe$/i);
  assert.deepEqual(execCalls[0].args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(execCalls[0].args[3], PROCESS_TABLE_COMMAND);

  const killed = calls.map((call) => call.args[1]);
  assert.deepEqual(killed.sort((a, b) => a - b), ['100', '200']);
});

// ---------------------------------------------------------------- process numbers

test('collectDescendants: a process from before is not the command\'s', () => {
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 100 },
  ];
  // 300 recorded 100 as its parent, but 300 was alive before the command
  // started, so it is not the command's.
  assert.deepEqual(collectDescendants(table, 100, new Set(['300'])), [200]);
  // Numbers in the set work the same as strings.
  assert.deepEqual(collectDescendants(table, 100, new Set([300])), [200]);
  // The walk does not go through an excluded process either.
  const table2 = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 200 },
  ];
  assert.deepEqual(collectDescendants(table2, 100, new Set(['200'])), []);
});

test('createKiller: exited skips the tree kill and only sweeps', async () => {
  const { spawn, calls } = fakeSpawn();
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 200 },
  ];
  const killer = createKiller({
    spawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100, { exited: true });
  // No tree kill: the command's own process had exited, so its number may
  // belong to another program by now.
  assert.equal(calls.length, 0);

  await tick();
  const killed = calls.map((call) => call.args[1]);
  assert.deepEqual(killed.sort((a, b) => a - b), ['200', '300']);
  assert.ok(!killed.includes('100'));
});

test('createKiller: before leaves the processes that were already alive', async () => {
  const { spawn, calls } = fakeSpawn();
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 100 },
  ];
  const killer = createKiller({
    spawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100, { before: new Set([300]) });
  await tick();
  const killed = calls.map((call) => call.args[1]);
  assert.ok(killed.includes('100'), 'the tree kill');
  assert.ok(killed.includes('200'), 'the real child');
  assert.ok(!killed.includes('300'), 'the process from before');
});

test('createRealKiller: snapshot returns the process table', async () => {
  const { spawn } = fakeSpawn();
  const execFile = (file, args, options, cb) => cb(null, '100,1\r\n200,100\r\n');
  const killer = createRealKiller({ spawn, execFile });
  assert.equal(typeof killer.snapshot, 'function');
  const table = await killer.snapshot();
  assert.deepEqual(table, [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
  ]);
});

// ---------------------------------------------------------------- reused numbers

test('parseProcessTable: the creation time is read when the line carries it', () => {
  const table = parseProcessTable('100,1,500\r\n200,100,600\r\n300,1\r\n');
  assert.deepEqual(table, [
    { pid: 100, ppid: 1, created: 500 },
    { pid: 200, ppid: 100, created: 600 },
    { pid: 300, ppid: 1 },
  ]);
});

test('PROCESS_TABLE_COMMAND reads the creation time', () => {
  assert.match(PROCESS_TABLE_COMMAND, /CreationDate/);
});

test('collectDescendants: a process created after the command exited is not its child', () => {
  // cmd.exe (100) exited at 1000. Windows gave its number to another
  // program, whose children (200 and 300) record 100 as their parent. They
  // were created after the exit, so they belong to that program, not to the
  // command, and the sweep does not walk through them either.
  const table = [
    { pid: 200, ppid: 100, created: 1500 },
    { pid: 300, ppid: 200, created: 1600 },
    { pid: 400, ppid: 100, created: 900 },
  ];
  const found = collectDescendants(table, 100, null, { exitedAt: 1000 });
  assert.deepEqual(found, [400]);
  // Without exitedAt the old rule stands: every recorded child is found.
  assert.deepEqual(collectDescendants(table, 100).sort((a, b) => a - b), [200, 300, 400]);
});

test('collectDescendants: the snapshot may list the command\'s own processes', () => {
  // The snapshot is started before the spawn but read a second later, so it
  // can list processes the command started. Those were created after
  // startedAt and are not excluded; the ones from before are.
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100, created: 1200 },
    { pid: 300, ppid: 100, created: 800 },
  ];
  const before = [
    { pid: 300, created: 800 },
    { pid: 200, created: 1200 },
  ];
  const found = collectDescendants(table, 100, before, { startedAt: 1000 });
  assert.deepEqual(found, [200]);
  // Without startedAt every process in the snapshot is excluded.
  assert.deepEqual(collectDescendants(table, 100, before), []);
});

test('createKiller: the before promise is awaited and the times are passed on', async () => {
  const { spawn, calls } = fakeSpawn();
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100, created: 900 },
    { pid: 300, ppid: 100, created: 1500 },
    { pid: 400, ppid: 100, created: 800 },
  ];
  const killer = createKiller({
    spawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100, {
    exited: true,
    before: Promise.resolve([{ pid: 400, created: 800 }]),
    startedAt: 1000,
    exitedAt: 1000,
  });
  await tick();
  // 200 is the command's orphan; 300 was created after the exit (a reused
  // number) and 400 was alive before the command.
  assert.deepEqual(calls.map((call) => call.args[1]), ['200']);
});

test('createRealKiller: the table with creation times is parsed and filtered', async () => {
  const { spawn, calls } = fakeSpawn();
  const execFile = (file, args, options, cb) => cb(null, '100,1,500\r\n200,100,900\r\n300,100,1500\r\n');
  const killer = createRealKiller({ spawn, execFile });

  killer(100, { exited: true, exitedAt: 1000 });
  await tick();

  const killed = calls.map((call) => call.args[1]);
  assert.ok(killed.includes('200'), 'the orphan created before the exit');
  assert.ok(!killed.includes('300'), 'the child of the program that reused the number');
});

test('collectDescendants: exitedAt only filters processes that carry a creation time', () => {
  // A table without creation times cannot be filtered, so every recorded
  // child is found, as before.
  const table = [
    { pid: 200, ppid: 100 },
    { pid: 300, ppid: 100, created: 1500 },
  ];
  const found = collectDescendants(table, 100, null, { exitedAt: 1000 });
  assert.deepEqual(found, [200]);
});

// ---------------------------------------------------------------- creation date shapes

test('PROCESS_TABLE_COMMAND: a CreationDate that is already a DateTime is used as it is', () => {
  // On some installs Get-CimInstance returns CreationDate as a System.DateTime.
  // ToDateTime on a DateTime throws for every process, the format step fails
  // with it, and the table comes back empty — the sweep finds no one. The
  // command must check the type before converting.
  assert.match(PROCESS_TABLE_COMMAND, /CreationDate -is \[datetime\]/);
  // The conversion of the DMTF string can still throw (a process with a bad
  // date), so it must be guarded: one bad process cannot take the whole
  // table down.
  assert.match(PROCESS_TABLE_COMMAND, /try\s*\{[^}]*ToDateTime/);
  assert.match(PROCESS_TABLE_COMMAND, /catch\s*\{\s*\$c\s*=\s*\$null\s*\}/);
  // A process with no creation date at all (the System Idle Process) still
  // gets a line, without the third field.
  assert.match(PROCESS_TABLE_COMMAND, /else\s*\{\s*'\{0\},\{1\}'/);
});

test('createRealKiller: a table with processes that carry no creation time is still swept', async () => {
  const { spawn, calls } = fakeSpawn();
  // Like the real table: the System Idle Process has no creation date, and
  // one child of the command has none either. A process without a creation
  // time cannot be filtered by exitedAt, so it is still killed.
  const execFile = (file, args, options, cb) =>
    cb(null, '0,0\r\n100,1,500\r\n200,100,900\r\n300,100\r\n');
  const killer = createRealKiller({ spawn, execFile });

  killer(100, { exited: true, exitedAt: 1000 });
  await tick();

  const killed = calls.map((call) => call.args[1]);
  assert.ok(killed.includes('200'), 'the orphan created before the exit');
  assert.ok(killed.includes('300'), 'the child with no creation time');
  assert.ok(!killed.includes('0'), 'the System Idle Process');
});

test('createRealKiller: the snapshot parses a table where some processes carry no creation time', async () => {
  // The runner filters the snapshot by creation time, so the snapshot must
  // parse the mixed table the fixed command prints: some lines with the
  // creation field, some without (the System Idle Process).
  const { spawn } = fakeSpawn();
  const execFile = (file, args, options, cb) => cb(null, '0,0\r\n100,1,500\r\n200,100\r\n');
  const killer = createRealKiller({ spawn, execFile });
  const table = await killer.snapshot();
  assert.deepEqual(table, [
    { pid: 0, ppid: 0 },
    { pid: 100, ppid: 1, created: 500 },
    { pid: 200, ppid: 100 },
  ]);
});

test('createRealKiller: a table where every line lacks the creation field still works', async () => {
  // The worst case: the command printed only "pid,ppid" lines. The sweep
  // cannot filter by time, but it still finds the orphans by the recorded
  // parent, so Stop ends them instead of hanging.
  const { spawn, calls } = fakeSpawn();
  const execFile = (file, args, options, cb) => cb(null, '100,1\r\n200,100\r\n300,1\r\n');
  const killer = createRealKiller({ spawn, execFile });

  killer(100, { exited: true, exitedAt: 1000 });
  await tick();

  const killed = calls.map((call) => call.args[1]);
  assert.deepEqual(killed.sort((a, b) => a - b), ['200']);
});

test('createKiller: a before that cannot be read leaves the sweep to the recorded parents', async () => {
  // The runner catches a failed snapshot, but the killer must not let one
  // rejected promise take the whole sweep down with it.
  const { spawn, calls } = fakeSpawn();
  const table = [
    { pid: 100, ppid: 1 },
    { pid: 200, ppid: 100 },
  ];
  const killer = createKiller({
    spawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });

  killer(100, { exited: true, before: Promise.reject(new Error('EPERM')) });
  await tick();

  const killed = calls.map((call) => call.args[1]);
  assert.deepEqual(killed, ['200']);
});