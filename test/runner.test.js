import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { createRunner, cutOutput, approvedCommand } from '../src/core/runner.js';
import { createKiller } from '../src/main/kill.js';

const win = path.win32;

// A fake spawn: the child emits its output and closes on the next tick,
// or never closes when neverClose is set.
function fakeSpawn({ exitCode = 0, stdout = [], stderr = [], neverClose = false } = {}) {
  const calls = [];
  let child = null;
  const spawn = (exe, args, opts) => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    calls.push({ exe, args, opts });
    if (!neverClose) {
      setTimeout(() => {
        for (const chunk of stdout) child.stdout.emit('data', Buffer.from(chunk));
        for (const chunk of stderr) child.stderr.emit('data', Buffer.from(chunk));
        child.emit('close', exitCode);
      }, 0);
    }
    return child;
  };
  return { spawn, calls, getChild: () => child };
}

function baseRunner(overrides = {}) {
  return createRunner({
    spawn: fakeSpawn().spawn,
    killTree: async () => {},
    makeTempDir: async () => 'C:\\tmp\\fresh',
    removeTempDir: async () => {},
    ...overrides,
  });
}

// ---------------------------------------------------------------- run

test('run: output, exit code and spawn options', async () => {
  const fake = fakeSpawn({ stdout: ['hello\n'], stderr: ['warn\n'], exitCode: 0 });
  const runner = baseRunner({ spawn: fake.spawn });

  const result = await runner.run({ exe: 'C:\\node\\node.exe', args: ['--test'], env: { A: '1' }, cwd: 'D:\\app' });

  assert.deepEqual(result, { ok: true, exitCode: 0, text: 'hello\nwarn\n', timedOut: false, stopped: false });
  assert.deepEqual(fake.calls[0], {
    exe: 'C:\\node\\node.exe',
    args: ['--test'],
    opts: { cwd: 'D:\\app', env: { A: '1' }, windowsVerbatimArguments: false, windowsHide: true },
  });
});

test('run: a non-zero exit code is not ok', async () => {
  const fake = fakeSpawn({ exitCode: 3, stdout: ['boom\n'] });
  const runner = baseRunner({ spawn: fake.spawn });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app' });

  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 3);
  assert.equal(result.text, 'boom\n');
});

test('run: <tmp> is replaced in args and env, and the folder is removed afterwards', async () => {
  const fake = fakeSpawn();
  const removed = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    makeTempDir: async () => 'C:\\tmp\\fresh1',
    removeTempDir: async (p) => { removed.push(p); },
  });

  await runner.run({
    exe: 'C:\\node\\node.exe',
    args: ['--allow-fs-read=<tmp>', '--allow-fs-write=<tmp>', '--test'],
    env: { SystemRoot: 'C:\\Windows', TEMP: '<tmp>', TMP: '<tmp>' },
    cwd: 'D:\\app',
  });

  assert.deepEqual(fake.calls[0].args, [
    '--allow-fs-read=C:\\tmp\\fresh1',
    '--allow-fs-write=C:\\tmp\\fresh1',
    '--test',
  ]);
  assert.deepEqual(fake.calls[0].opts.env, { SystemRoot: 'C:\\Windows', TEMP: 'C:\\tmp\\fresh1', TMP: 'C:\\tmp\\fresh1' });
  assert.deepEqual(removed, ['C:\\tmp\\fresh1']);
});

test('run: verbatim is passed through to spawn', async () => {
  const fake = fakeSpawn();
  const runner = baseRunner({ spawn: fake.spawn });

  await runner.run({ exe: 'cmd', args: ['/c', 'x'], env: {}, cwd: 'D:\\app', verbatim: true });

  assert.equal(fake.calls[0].opts.windowsVerbatimArguments, true);
});

test('run: onOutput sees every chunk', async () => {
  const fake = fakeSpawn({ stdout: ['one\n', 'two\n'], stderr: ['err\n'] });
  const runner = baseRunner({ spawn: fake.spawn });
  const seen = [];

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', onOutput: (chunk) => seen.push(chunk) });

  assert.deepEqual(seen, ['one\n', 'two\n', 'err\n']);
});

test('run: the time limit stops the process tree', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    killTree: async (pid) => {
      kills.push(pid);
      setTimeout(() => fake.getChild().emit('close', 1), 0);
    },
  });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });

  assert.equal(result.timedOut, true);
  assert.equal(result.stopped, false);
  assert.equal(result.ok, false);
  assert.deepEqual(kills, [4242]);
});

test('run: aborting the signal stops the process tree', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    killTree: async (pid) => {
      kills.push(pid);
      setTimeout(() => fake.getChild().emit('close', 1), 0);
    },
  });
  const controller = new AbortController();

  const promise = runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  const result = await promise;

  assert.equal(result.stopped, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.ok, false);
  assert.deepEqual(kills, [4242]);
});

test('run: a signal that is already aborted stops before spawning', async () => {
  const fake = fakeSpawn();
  const kills = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    killTree: async (pid) => { kills.push(pid); },
  });
  const controller = new AbortController();
  controller.abort();

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', signal: controller.signal });

  assert.equal(result.stopped, true);
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(kills, []);
});

test('run: ERR_ACCESS_DENIED adds the locked-mode note', async () => {
  const fake = fakeSpawn({ exitCode: 1, stdout: ['Error: ERR_ACCESS_DENIED: access denied\n'] });
  const runner = baseRunner({ spawn: fake.spawn });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app' });

  assert.ok(result.text.endsWith(
    'This ran in locked mode, which blocks writing to the project, the network and other programs.'
  ));
});

test('run: the locked-mode note only appears when the run failed', async () => {
  const fake = fakeSpawn({ exitCode: 0, stdout: ['ERR_ACCESS_DENIED mentioned in output\n'] });
  const runner = baseRunner({ spawn: fake.spawn });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app' });

  assert.equal(result.ok, true);
  assert.equal(result.text, 'ERR_ACCESS_DENIED mentioned in output\n');
});

// ------------------------------------------------------- cutOutput

test('cutOutput: the first 3000 and last 5000 characters with a line between', () => {
  const text = 'a'.repeat(10000);
  const cut = cutOutput(text);

  assert.ok(cut.startsWith('a'.repeat(3000)));
  assert.ok(cut.endsWith('a'.repeat(5000)));
  assert.ok(cut.includes('2000 characters cut'));
  assert.equal(cut.length, 3000 + 5000 + '\n... 2000 characters cut ...\n'.length);
});

test('cutOutput: short output is untouched', () => {
  assert.equal(cutOutput('hello\n'), 'hello\n');
  assert.equal(cutOutput(''), '');
});

// ------------------------------------------------------- approvedCommand

test('approvedCommand: the exact cmd.exe shape', () => {
  const r = approvedCommand({
    command: 'npm install',
    cwd: 'D:\\app',
    baseEnv: { SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows' },
  });

  assert.equal(r.exe, win.join('C:\\Windows', 'System32', 'cmd.exe'));
  assert.deepEqual(r.args, ['/d', '/s', '/c', '"chcp 65001>nul & npm install"']);
  assert.deepEqual(r.env, { SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows', PYTHONUTF8: '1' });
  assert.equal(r.cwd, 'D:\\app');
  assert.equal(r.verbatim, true);
});

// ------------------------------------------------------- hidden-check fixes

// A fake spawn whose child emits raw Buffers and can emit "error".
function rawSpawn({ chunks = [], error = null, closeAfterError = false } = {}) {
  let child = null;
  const spawn = (exe, args, opts) => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => {
      for (const chunk of chunks) child.stdout.emit('data', chunk);
      if (error) {
        child.emit('error', error);
        if (closeAfterError) child.emit('close', null);
      } else {
        child.emit('close', 0);
      }
    }, 0);
    return child;
  };
  return { spawn, getChild: () => child };
}

test('run: a program that does not exist answers with the error, not a crash', async () => {
  const fake = rawSpawn({ error: Object.assign(new Error('spawn C:\\nope\\node.exe ENOENT'), { code: 'ENOENT' }) });
  const runner = baseRunner({ spawn: fake.spawn });

  const result = await runner.run({ exe: 'C:\\nope\\node.exe', args: [], env: {}, cwd: 'D:\\app' });

  assert.equal(result.ok, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.stopped, false);
  assert.match(result.text, /ENOENT/);
});

test('run: spawn itself throwing answers with the error', async () => {
  const runner = baseRunner({
    spawn: () => {
      throw new Error('spawn bad.exe EACCES');
    },
  });

  const result = await runner.run({ exe: 'bad.exe', args: [], env: {}, cwd: 'D:\\app' });

  assert.deepEqual(result, { ok: false, exitCode: null, text: 'spawn bad.exe EACCES', timedOut: false, stopped: false });
});

test('run: output split inside a character is decoded correctly', async () => {
  const full = Buffer.from('готово\n', 'utf8');
  // Split at byte 3, in the middle of the second character, so the first
  // chunk ends with a dangling lead byte and the second starts with a
  // dangling continuation byte.
  const fake = rawSpawn({ chunks: [full.subarray(0, 3), full.subarray(3)] });
  const runner = baseRunner({ spawn: fake.spawn });
  const seen = [];

  const result = await runner.run({
    exe: 'x', args: [], env: {}, cwd: 'D:\\app',
    onOutput: (chunk) => seen.push(chunk),
  });

  assert.equal(result.text, 'готово\n');
  assert.equal(seen.join(''), 'готово\n');
});

test('run: stdout and stderr decode on their own streams', async () => {
  let child = null;
  const spawn = (exe, args, opts) => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => {
      // Each stream splits "а" (two bytes) across two chunks.
      const a = Buffer.from('а щ', 'utf8');
      child.stdout.emit('data', a.subarray(0, 1));
      child.stdout.emit('data', a.subarray(1));
      const b = Buffer.from('б щ', 'utf8');
      child.stderr.emit('data', b.subarray(0, 1));
      child.stderr.emit('data', b.subarray(1));
      child.emit('close', 0);
    }, 0);
    return child;
  };
  const runner = baseRunner({ spawn });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app' });

  assert.equal(result.text, 'а щб щ');
});

test('run: huge output keeps the head, the tail and the right cut count', async () => {
  const chunk = 'x'.repeat(5000);
  const count = 2000; // 10,000,000 characters in total
  let child = null;
  const spawn = (exe, args, opts) => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => {
      for (let i = 0; i < count; i++) child.stdout.emit('data', Buffer.from(chunk));
      child.emit('close', 0);
    }, 0);
    return child;
  };
  const runner = baseRunner({ spawn });
  let chunksSeen = 0;

  const result = await runner.run({
    exe: 'x', args: [], env: {}, cwd: 'D:\\app',
    onOutput: () => { chunksSeen++; },
  });

  const total = chunk.length * count;
  assert.equal(chunksSeen, count);
  assert.ok(result.text.startsWith('x'.repeat(3000)));
  assert.ok(result.text.endsWith('x'.repeat(5000)));
  assert.ok(result.text.includes(`\n... ${total - 8000} characters cut ...\n`));
  assert.equal(result.text.length, 3000 + 5000 + `\n... ${total - 8000} characters cut ...\n`.length);
});

test('run: stop pressed while makeTempDir works means the command never starts', async () => {
  const fake = fakeSpawn();
  const removed = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    makeTempDir: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 'C:\\tmp\\slow';
    },
    removeTempDir: async (p) => { removed.push(p); },
  });
  const controller = new AbortController();

  const promise = runner.run({
    exe: 'C:\\node\\node.exe',
    args: ['--allow-fs-read=<tmp>', '--test'],
    env: { TEMP: '<tmp>' },
    cwd: 'D:\\app',
    signal: controller.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  const result = await promise;

  assert.equal(result.stopped, true);
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, null);
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(removed, ['C:\\tmp\\slow']);
});

test('run: an approved command keeps <tmp> in its text and no temp folder is made', async () => {
  const fake = fakeSpawn({ stdout: ['sorted\n'] });
  let made = 0;
  const removed = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    makeTempDir: async () => { made++; return 'C:\\tmp\\fresh'; },
    removeTempDir: async (p) => { removed.push(p); },
  });
  const approved = approvedCommand({
    command: 'sort <tmp>sorted.txt',
    cwd: 'D:\\app',
    baseEnv: { SystemRoot: 'C:\\Windows' },
  });

  const result = await runner.run(approved);

  assert.equal(made, 0);
  assert.deepEqual(removed, []);
  assert.equal(fake.calls[0].exe, approved.exe);
  assert.deepEqual(fake.calls[0].args, ['/d', '/s', '/c', '"chcp 65001>nul & sort <tmp>sorted.txt"']);
  assert.equal(fake.calls[0].opts.windowsVerbatimArguments, true);
  assert.equal(result.ok, true);
});

test('run: spawn throwing removes the fresh temp folder', async () => {
  const removed = [];
  const runner = baseRunner({
    spawn: () => {
      throw new Error('spawn node.exe EACCES');
    },
    makeTempDir: async () => 'C:\\tmp\\doomed',
    removeTempDir: async (p) => { removed.push(p); },
  });

  const result = await runner.run({
    exe: 'C:\\node\\node.exe',
    args: ['--allow-fs-write=<tmp>', '--test'],
    env: { TEMP: '<tmp>' },
    cwd: 'D:\\app',
  });

  assert.deepEqual(result, { ok: false, exitCode: null, text: 'spawn node.exe EACCES', timedOut: false, stopped: false });
  assert.deepEqual(removed, ['C:\\tmp\\doomed']);
});

test('run: removeTempDir failing does not lose the result', async () => {
  const fake = fakeSpawn({ stdout: ['done\n'] });
  const runner = baseRunner({
    spawn: fake.spawn,
    makeTempDir: async () => 'C:\\tmp\\busy',
    removeTempDir: async () => {
      throw new Error('EBUSY: resource busy or locked');
    },
  });

  const result = await runner.run({
    exe: 'C:\\node\\node.exe',
    args: ['--allow-fs-write=<tmp>', '--test'],
    env: { TEMP: '<tmp>' },
    cwd: 'D:\\app',
  });

  assert.deepEqual(result, { ok: true, exitCode: 0, text: 'done\n', timedOut: false, stopped: false });
});

// ------------------------------------------------------- process numbers

test('run: killTree is told the child has exited when it has', async () => {
  // `start /b`: cmd.exe exits at once while the run goes on, and "close"
  // never comes. By the time the limit hits, the number may belong to
  // another program, so killTree must be told { exited: true }.
  let child = null;
  const spawn = () => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => child.emit('exit', 0, null), 0);
    return child;
  };
  const kills = [];
  const runner = baseRunner({
    spawn,
    killTree: (pid, options) => { kills.push({ pid, options }); },
  });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10, graceMs: 10 });

  assert.equal(result.timedOut, true);
  assert.equal(kills.length, 1);
  assert.equal(kills[0].pid, 4242);
  assert.equal(kills[0].options.exited, true);
});

test('run: killTree is told exited false while the child is alive', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    killTree: (pid, options) => {
      kills.push({ pid, options });
      setTimeout(() => fake.getChild().emit('close', 1), 0);
    },
  });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });

  assert.equal(result.timedOut, true);
  assert.equal(kills.length, 1);
  assert.equal(kills[0].options.exited, false);
});

test('run: killTree is told when the command started and when its process exited', async () => {
  // The sweep needs the times to tell which processes the command really
  // started: a program that reused the number after the exit must keep its
  // own children.
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => child.emit('exit', 0, null), 0);
    return child;
  };
  const kills = [];
  const runner = baseRunner({
    spawn,
    killTree: (pid, options) => { kills.push({ pid, options }); },
  });

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10, graceMs: 10 });

  assert.equal(kills.length, 1);
  assert.equal(typeof kills[0].options.startedAt, 'number');
  assert.equal(typeof kills[0].options.exitedAt, 'number');
  assert.ok(kills[0].options.exitedAt >= kills[0].options.startedAt);
});

test('run: exitedAt is null while the child is still alive', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const runner = baseRunner({
    spawn: fake.spawn,
    killTree: (pid, options) => {
      kills.push({ pid, options });
      setTimeout(() => fake.getChild().emit('close', 1), 0);
    },
  });

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });

  assert.equal(kills.length, 1);
  assert.equal(typeof kills[0].options.startedAt, 'number');
  assert.equal(kills[0].options.exitedAt, null);
});

test('run: a snapshot that throws on the spot leaves before empty', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const killTree = (pid, options) => {
    kills.push({ pid, options });
    setTimeout(() => fake.getChild().emit('close', 1), 0);
  };
  killTree.snapshot = () => { throw new Error('EPERM'); };
  const runner = baseRunner({ spawn: fake.spawn, killTree });

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });

  assert.equal(kills.length, 1);
  assert.equal(kills[0].options.before, null);
});

test('run: the sweep spares the children of a program that reused the number', async () => {
  // End to end: the command's cmd.exe exits at once (`start /b`), the run
  // goes on, and by the time the limit hits the number can belong to another
  // program. The runner's times and the killer's sweep together must end the
  // command's own orphan and nothing below the program that reused the
  // number.
  const now = Date.now();
  let child = null;
  const spawn = () => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => child.emit('exit', 0, null), 0);
    return child;
  };
  const killed = [];
  const killSpawn = (file, args) => { killed.push(Number(args[1])); };
  const table = [
    { pid: 5000, ppid: 4242, created: now - 100 }, // the command's orphan
    { pid: 6000, ppid: 4242, created: now + 100 }, // child of the program that reused 4242
    { pid: 7000, ppid: 6000, created: now + 200 }, // below it
  ];
  const killer = createKiller({
    spawn: killSpawn,
    listProcesses: async () => table,
    taskkillPath: 'C:\\Windows\\System32\\taskkill.exe',
  });
  const runner = createRunner({
    spawn,
    killTree: killer,
    makeTempDir: async () => 'C:\\tmp\\fresh',
    removeTempDir: async () => {},
  });

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10, graceMs: 10 });
  await new Promise((resolve) => setTimeout(resolve, 5));

  assert.ok(killed.includes(5000), 'the orphan the command really left behind');
  assert.ok(!killed.includes(6000), 'the child of the program that reused the number');
  assert.ok(!killed.includes(7000), 'everything below it');
});

test('run: the snapshot is started before the spawn but does not delay it', async () => {
  // Reading the process table takes about a second on the real machine, so
  // the runner starts the snapshot without waiting for it: the command must
  // not start a second later. The killer waits for the snapshot when it
  // needs it, so the run still carries it.
  const fake = fakeSpawn({ neverClose: true });
  const order = [];
  const kills = [];
  const killTree = (pid, options) => {
    kills.push({ pid, options });
    setTimeout(() => fake.getChild().emit('close', 1), 0);
  };
  killTree.snapshot = () => {
    order.push('snapshot');
    return new Promise((resolve) => setTimeout(() => resolve([{ pid: 100, ppid: 1 }]), 100));
  };
  const spawn = (exe, args, opts) => {
    order.push('spawn');
    return fake.spawn(exe, args, opts);
  };
  const runner = baseRunner({ spawn, killTree });

  const started = Date.now();
  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });
  const elapsed = Date.now() - started;

  assert.deepEqual(order, ['snapshot', 'spawn']);
  assert.ok(elapsed < 100, `the slow snapshot delayed the run (${elapsed} ms)`);
  assert.deepEqual(await kills[0].options.before, [{ pid: 100, ppid: 1 }]);
});

test('run: a snapshot that cannot be read leaves before empty', async () => {
  const fake = fakeSpawn({ neverClose: true });
  const kills = [];
  const killTree = (pid, options) => {
    kills.push({ pid, options });
    setTimeout(() => fake.getChild().emit('close', 1), 0);
  };
  killTree.snapshot = async () => { throw new Error('EPERM'); };
  const runner = baseRunner({ spawn: fake.spawn, killTree });

  await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10 });

  assert.equal(kills.length, 1);
  assert.equal(await kills[0].options.before, null);
});

test('run: the grace period ends the run when close never comes', async () => {
  // A process the command left behind still holds the output: "close" never
  // fires. After the kill the tree gets graceMs to let go, then the run goes
  // on with the output it collected.
  let child = null;
  const spawn = () => {
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 4242;
    setTimeout(() => {
      child.stdout.emit('data', Buffer.from('hello\n'));
      child.emit('exit', 0, null);
    }, 0);
    return child;
  };
  const runner = baseRunner({ spawn, killTree: () => {} });

  const result = await runner.run({ exe: 'x', args: [], env: {}, cwd: 'D:\\app', timeoutMs: 10, graceMs: 20 });

  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  assert.equal(result.text, 'hello\n');
});