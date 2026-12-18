// commands.js — may this command run by itself, or must we ask?
//
// The model asks for a command as one line of text. classifyCommand decides
// between three results: run it by itself ("auto"), ask the person ("ask"),
// or refuse ("refuse"). When in doubt, the answer is "ask".
//
// The git conditions, the link scan and the git config reader live in
// command-gates.js and are re-exported from here.

import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInside } from './paths.js';
import { matchGitForm, checkGit, gitEnv, scanForLinks, createGitKeyReader } from './command-gates.js';

export { scanForLinks, createGitKeyReader };

const win = path.win32;

// The flags every locked Node command starts with.
const NODE_LOCK_FLAGS = ['--permission', '--no-experimental-sqlite', '--no-experimental-ffi'];

const SCRIPT_EXT = ['.js', '.mjs', '.cjs'];

// Paths in the safe forms may contain only these characters and may not start
// with a dash.
const PATH_CHARS = /^(?!-)[A-Za-z0-9_./\\-]+$/;

// Invisible or right-to-left control characters: C0 controls (tab allowed),
// DEL and C1, the soft hyphen, the Arabic letter mark, the Mongolian vowel
// separator, zero-width and bidi marks, the word joiner and invisible
// operators, the byte order mark, and the tag characters. Such a character
// can make the card show something different from what runs, so the command
// is refused.
const HIDDEN_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/u;

// Trim and collapse spaces. Line breaks are refused before this, so they are
// not collapsed away.
function normalizeCommand(command) {
  return command.trim().replace(/[ \t]+/g, ' ');
}

function matchNodeForm(tokens) {
  if (tokens[0] !== 'node') return null;
  if (tokens[1] === '--test') {
    return { kind: 'node-test', paths: tokens.slice(2) };
  }
  if (tokens.length === 2 && SCRIPT_EXT.includes(win.extname(tokens[1]).toLowerCase())) {
    return { kind: 'node-file', file: tokens[1] };
  }
  return null;
}

function matchNpmTest(tokens) {
  return tokens.length === 2 && tokens[0] === 'npm' && tokens[1] === 'test' ? { kind: 'npm-test' } : null;
}

// Ask, or refuse when the folder has read access and nothing can be approved.
function notAuto(readOnly, root, why) {
  if (readOnly) {
    return {
      mode: 'refuse',
      reason: `The folder ${root} has read access, so commands cannot be approved. ${why}`,
    };
  }
  return { mode: 'ask', why };
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

// One path token of a node form: its shape, then resolveInside, then existence.
// -> { ok: true, absPath } or { ok: false, why }.
async function checkPathToken(root, token, mustBeFile) {
  if (!PATH_CHARS.test(token)) {
    return {
      ok: false,
      why: `The path "${token}" holds characters outside letters, digits, _ . / \\ -, or starts with a dash, so it is not a test file path.`,
    };
  }
  const resolved = await resolveInside(root, token);
  if (!resolved.ok) return { ok: false, why: resolved.reason };
  if (!(await exists(resolved.absPath))) {
    return { ok: false, why: `The file ${resolved.absPath} does not exist.` };
  }
  if (mustBeFile) {
    try {
      const stat = await fs.stat(resolved.absPath);
      if (!stat.isFile()) return { ok: false, why: `The path ${resolved.absPath} is a folder, not a file.` };
    } catch (err) {
      return { ok: false, why: `The file ${resolved.absPath} could not be read: ${err.message}` };
    }
  }
  return { ok: true, absPath: resolved.absPath };
}

// The conditions of the node forms: every path resolves inside the root and
// exists. Returns the real locations of the files.
async function checkNodePaths(root, form) {
  const files = [];
  const tokens = form.kind === 'node-file' ? [form.file] : form.paths;
  for (const token of tokens) {
    const checked = await checkPathToken(root, token, form.kind === 'node-file');
    if (!checked.ok) return { ok: false, why: checked.why };
    files.push(checked.absPath);
  }
  return { ok: true, files };
}

// "npm test" is safe only when scripts.test is itself one of the two node
// forms and there is no pretest or posttest script.
async function resolveNpmTest(root) {
  let text;
  try {
    text = await fs.readFile(win.join(root, 'package.json'), 'utf8');
  } catch {
    return { ok: false, why: 'npm test needs a package.json in the root, and there is none that can be read.' };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, why: 'The package.json in the root is not valid JSON, so npm test must be approved.' };
  }
  const scripts = data && typeof data === 'object' && !Array.isArray(data) ? data.scripts : undefined;
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) {
    return { ok: false, why: 'The package.json in the root has no scripts, so npm test must be approved.' };
  }
  if (typeof scripts.pretest === 'string' || typeof scripts.posttest === 'string') {
    return { ok: false, why: 'The package.json has a pretest or posttest script, so npm test must be approved.' };
  }
  if (typeof scripts.test !== 'string' || scripts.test.trim() === '') {
    return { ok: false, why: 'The package.json has no test script, so npm test must be approved.' };
  }
  const tokens = normalizeCommand(scripts.test).split(' ');
  const form = matchNodeForm(tokens);
  if (!form) {
    return { ok: false, why: `The test script "${scripts.test}" is not a node --test or node <file> command, so npm test must be approved.` };
  }
  return { ok: true, form };
}

// The environment of a locked node run: only these three variables.
function nodeEnv(baseEnv) {
  return {
    SystemRoot: baseEnv.SystemRoot ?? '',
    TEMP: '<tmp>',
    TMP: '<tmp>',
  };
}

// Is this program path the root itself or somewhere below it? Compared with
// win.relative, so D:\app-private is not inside D:\app.
function isInsideRoot(program, root) {
  const rel = win.relative(root, program);
  return rel === '' || (!rel.startsWith('..') && !win.isAbsolute(rel));
}

function buildAuto(form, { root, settings, emptyDir, baseEnv, normalized, files }) {
  const cwd = root;
  const label = normalized;
  if (form.kind === 'git') {
    return {
      mode: 'auto',
      exe: settings.gitPath,
      args: [
        '--no-pager',
        `--git-dir=${win.join(root, '.git')}`,
        `--work-tree=${root}`,
        '-c', 'core.fsmonitor=false',
        '-c', `core.hooksPath=${emptyDir}`,
        ...form.sub,
      ],
      env: gitEnv(baseEnv),
      cwd,
      label,
    };
  }
  const args = [
    ...NODE_LOCK_FLAGS,
    `--allow-fs-read=${root}`,
    '--allow-fs-read=<tmp>',
    '--allow-fs-write=<tmp>',
  ];
  if (form.kind === 'node-file') {
    args.push(files[0]);
  } else {
    // In locked mode node --test does not find files given as absolute
    // paths, so the test files go in relative to the root.
    args.push('--test', '--test-isolation=none', ...files.map((file) => win.relative(root, file)));
  }
  return {
    mode: 'auto',
    exe: settings.nodePath,
    args,
    env: nodeEnv(baseEnv),
    cwd,
    label,
  };
}

export async function classifyCommand({
  command,
  root,
  folder,
  settings,
  emptyDir,
  baseEnv,
  readGitKeys,
  scanForLinks: scanFn,
}) {
  if (typeof command !== 'string') {
    return { mode: 'refuse', reason: 'The command is not text.' };
  }
  if (command.includes('\n') || command.includes('\r')) {
    return {
      mode: 'refuse',
      reason: 'The command contains a line break, and approved commands run through cmd.exe as one line.',
    };
  }
  if (HIDDEN_CHARS.test(command)) {
    return {
      mode: 'refuse',
      reason: 'The command contains invisible or right-to-left control characters, so the card could show something different from what runs.',
    };
  }
  const normalized = normalizeCommand(command);
  if (normalized === '') {
    return { mode: 'refuse', reason: 'The command is empty.' };
  }

  const readOnly = folder.access === 'read';
  const tokens = normalized.split(' ');

  const form = matchGitForm(tokens) || matchNodeForm(tokens) || matchNpmTest(tokens);
  if (!form) {
    return notAuto(readOnly, root, 'This command can reach files outside your folder.');
  }

  // The program must have been found at an absolute path outside the root.
  const program = form.kind === 'git' ? settings.gitPath : settings.nodePath;
  if (typeof program !== 'string' || !win.isAbsolute(program) || isInsideRoot(program, root)) {
    return notAuto(
      readOnly,
      root,
      `The program ${program} was not found at an absolute path outside the folder ${root}, so it cannot be trusted to run by itself.`,
    );
  }

  // npm test stands for the node command in its test script.
  if (form.kind === 'npm-test') {
    const resolved = await resolveNpmTest(root);
    if (!resolved.ok) return notAuto(readOnly, root, resolved.why);
    Object.assign(form, resolved.form);
  }

  // Blocking the network in a locked Node command needs Node 26 or later.
  if (form.kind !== 'git' && settings.nodeMajor < 26) {
    return notAuto(
      readOnly,
      root,
      `Blocking the network in a locked Node command needs Node 26 or later, and this laptop has Node ${settings.nodeMajor}.`,
    );
  }

  if (!folder.autoRun) {
    return notAuto(readOnly, root, `The folder ${root} has autoRun off, so safe commands must be approved.`);
  }

  let files = [];
  if (form.kind === 'git') {
    const check = await checkGit(root, readGitKeys);
    if (!check.ok) return notAuto(readOnly, root, check.why);
  } else {
    const check = await checkNodePaths(root, form);
    if (!check.ok) return notAuto(readOnly, root, check.why);
    files = check.files;
  }

  // No symbolic links or junctions anywhere in the root. A scan that throws
  // cannot tell, so the command asks.
  let scan;
  try {
    scan = await (scanFn || scanForLinks)(root, {});
  } catch (err) {
    scan = { clean: false, why: `The scan of ${root} could not be run: ${err && err.message ? err.message : err}` };
  }
  if (!scan.clean) return notAuto(readOnly, root, scan.why);

  return buildAuto(form, { root, settings, emptyDir, baseEnv, normalized, files });
}

// check_syntax: the same locked shape as other node commands, but it works
// even with autoRun off or links in the root, because node --check does not
// run the file. It gets read access to that one file only.
export async function syntaxCommand({ path: requested, root, settings, baseEnv }) {
  if (typeof requested !== 'string' || requested.trim() === '') {
    return { mode: 'refuse', reason: 'No file was given to check.' };
  }
  if (settings.nodeMajor < 26) {
    return {
      mode: 'refuse',
      reason: `Blocking the network in a locked Node command needs Node 26 or later, and this laptop has Node ${settings.nodeMajor}.`,
    };
  }
  const resolved = await resolveInside(root, requested);
  if (!resolved.ok) return { mode: 'refuse', reason: resolved.reason };

  const file = resolved.absPath;
  if (!SCRIPT_EXT.includes(win.extname(file).toLowerCase())) {
    return {
      mode: 'refuse',
      reason: `The file ${file} is not a .js, .mjs or .cjs file, so node --check cannot check it.`,
    };
  }
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return { mode: 'refuse', reason: `The path ${file} is a folder, not a file.` };
  } catch {
    return { mode: 'refuse', reason: `The file ${file} does not exist.` };
  }

  return {
    mode: 'auto',
    exe: settings.nodePath,
    args: [...NODE_LOCK_FLAGS, `--allow-fs-read=${file}`, '--check', file],
    env: nodeEnv(baseEnv),
    cwd: root,
    label: `node --check ${requested.trim()}`,
  };
}