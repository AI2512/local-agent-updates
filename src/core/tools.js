// tools.js — connects each tool call to the modules above.
//
// createToolRunner returns runTool({ callId, name, args, signal }), which
// answers { text, failed }. The text is what the model receives; failed says
// the tool could not do its job (bad arguments, a refused path, a refused
// command). A change the person rejected, a command with a non-zero exit code
// and a search that found nothing are normal results, not failures.
//
// classify(command) and checkSyntax(path) are classifyCommand and syntaxCommand
// with everything else filled in. askPerson(request) waits for a decision and
// resolves to { allowed, note }; a stop resolves it as not allowed. The promise
// may carry an approvalId, which the single "approval" event carries with it,
// so the window answers with the id decide takes.

import fs from 'node:fs/promises';
import path from 'node:path';
import { listFiles, searchText, readFile } from './files.js';
import { findFiles } from './find-files.js';
import { createTaskTools } from './task-tools.js';
import { approvedCommand } from './runner.js';
import { resolveInside, resolveReadable } from './paths.js';

const win = path.win32;
const SCRIPT_EXT = ['.js', '.mjs', '.cjs'];
const STOPPED_TEXT = 'Stopped by the person.';
const DEFAULT_SECONDS = 120;
const MAX_SECONDS = 3600;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(text) {
  return { text, failed: true };
}

export function createToolRunner({
  folder, taskId, changes, runner, classify, checkSyntax,
  baseEnv, askPerson, isAcceptAll, allowsCommands = () => false, onEvent,
  lockedCommand = null, lockReason = null,
  readGuard = null, extraTools = null,
}) {
  const root = folder.path;
  // Full access mode: the read tools take any path except the blocked list.
  const readDeps = readGuard
    ? { resolve: (r, q) => resolveReadable(r, q, readGuard), skip: readGuard.skipEntry }
    : {};
  const readOnly = folder.access === 'read';
  // With the folder lock, an approved command runs at Low integrity (folder-lock.js).
  const commandSpec = (command) => (lockedCommand ? lockedCommand(command) : approvedCommand({ command, cwd: root, baseEnv }));

  function emit(event) {
    if (typeof onEvent === 'function') onEvent({ taskId, ...event });
  }

  // ---------------------------------------------------------------- arguments

  // The arguments arrive as the model wrote them: a JSON string, or an object
  // when a caller already parsed them.
  function parseArgs(args) {
    if (args === undefined || args === null) return { ok: true, value: {} };
    if (typeof args === 'string') {
      let value;
      try {
        value = JSON.parse(args);
      } catch {
        return { ok: false, reason: 'The arguments are not valid JSON. Send them as one JSON object, for example {"path": "src/app.js"}.' };
      }
      if (isPlainObject(value)) return { ok: true, value };
      return { ok: false, reason: 'The arguments are not a JSON object. Send one JSON object, for example {"path": "src/app.js"}.' };
    }
    if (isPlainObject(args)) return { ok: true, value: args };
    return { ok: false, reason: 'The arguments are not a JSON object. Send one JSON object, for example {"path": "src/app.js"}.' };
  }

  function textArg(value, name) {
    if (typeof value !== 'string' || value.trim() === '') {
      return `The ${name} argument is missing. Give ${name === 'path' ? 'the file, for example "src/app.js"' : `the ${name} as text`}.`;
    }
    return null;
  }

  // ---------------------------------------------------------------- approval

  // askPerson may never answer because the person stopped; then the stop wins.
  function waitApproval(request, signal) {
    return new Promise((resolve) => {
      if (signal && signal.aborted) {
        resolve({ allowed: false, note: STOPPED_TEXT, stopped: true });
        return;
      }
      let settled = false;
      const finish = (decision) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(decision);
      };
      const onAbort = () => finish({ allowed: false, note: STOPPED_TEXT, stopped: true });
      if (signal) signal.addEventListener('abort', onAbort);
      Promise.resolve(request).then(finish, () => finish({ allowed: false, note: STOPPED_TEXT, stopped: true }));
    });
  }

  // ---------------------------------------------------------------- processes

  async function runProcess(callId, spec, signal, seconds = DEFAULT_SECONDS) {
    const result = await runner.run({
      exe: spec.exe,
      args: spec.args,
      env: spec.env,
      cwd: spec.cwd, deniedNote: spec.deniedNote,
      verbatim: spec.verbatim === true, timeoutMs: seconds * 1000,
      onOutput: (piece) => emit({ type: 'tool-output', callId, text: piece }),
      signal,
    });
    if (result.stopped) return { text: STOPPED_TEXT, failed: false };
    if (result.timedOut) {
      const more = seconds < MAX_SECONDS ? ` If it needs longer, run it again with a larger timeout_seconds (at most ${MAX_SECONDS}).` : '';
      return { text: `The command timed out after ${seconds} seconds and was stopped.${more}\n${result.text}`, failed: true };
    }
    const head = result.ok ? 'The command finished with exit code 0.' : `The command finished with exit code ${result.exitCode}.`;
    return { text: result.text === '' ? head : `${head}\n${result.text}`, failed: false };
  }

  // ---------------------------------------------------------------- changes

  async function decideChange(callId, name, change, signal) {
    if (change.status === 'applied') {
      emit({ type: 'change-saved', callId, name, path: change.path });
      return { text: `The change to ${change.path} was saved (accept all in this task).`, failed: false };
    }
    if (isAcceptAll() && change.kind !== 'delete') {
      const applied = await changes.apply(change.id);
      if (!applied.ok) {
        return { text: `The change to ${change.path} was not saved: ${applied.reason} Read the file again.`, failed: true };
      }
      emit({ type: 'change-saved', callId, name, path: change.path });
      return { text: `The change to ${change.path} was saved (accept all in this task).`, failed: false };
    }

    // askPerson registers the approval and returns a promise that carries the
    // approvalId; the single "approval" event below carries that id, so the
    // window answers with the id decide takes.
    const request = { kind: 'change', callId, name, change };
    const pending = askPerson(request);
    emit({ type: 'approval', approvalId: pending && pending.approvalId, callId, name, kind: 'change', change, request });
    const decision = await waitApproval(pending, signal);
    emit({ type: 'approval-done', callId, allowed: decision.allowed });

    if (!decision.allowed) {
      if (decision.stopped) {
        // The person stopped while waiting. The change must not stay
        // "proposed", or a later "accept all in this task" would save the
        // change the person stopped.
        await changes.reject(change.id, STOPPED_TEXT);
        return { text: STOPPED_TEXT, failed: false };
      }
      await changes.reject(change.id, decision.note || undefined);
      const note = decision.note && decision.note !== '' ? ` The person wrote: "${decision.note}"` : '';
      return { text: `The person rejected the change to ${change.path}.${note} Keep it in mind and try another way.`, failed: false };
    }
    // "Accept all in this task" may have saved this change already: the
    // decision that carried acceptAll saves every proposed change of the
    // task before the tool runner gets here.
    const current = changes.get(change.id);
    if (current && current.status === 'applied') {
      emit({ type: 'change-saved', callId, name, path: change.path });
      return { text: `The change to ${change.path} was saved (accept all in this task).`, failed: false };
    }
    const applied = await changes.apply(change.id);
    if (!applied.ok) {
      return { text: `The change to ${change.path} was not saved: ${applied.reason} Read the file again.`, failed: true };
    }
    emit({ type: 'change-saved', callId, name, path: change.path });
    return { text: `The change to ${change.path} was saved.`, failed: false };
  }

  async function propose(callId, name, args, signal) {
    const missing = textArg(args.path, 'path');
    if (missing) return fail(missing);
    if (readOnly) {
      return fail(`The folder ${root} has read access, so ${name} cannot propose changes. Describe the change and let the person make it.`);
    }
    let proposed;
    if (name === 'edit_file') {
      if (typeof args.old_text !== 'string') return fail('The old_text argument is missing. Give the exact text to replace, copied from the file.');
      if (typeof args.new_text !== 'string') return fail('The new_text argument is missing. Give the text that replaces old_text.');
      proposed = await changes.proposeEdit({ taskId, callId, root, path: args.path, oldText: args.old_text, newText: args.new_text, replaceAll: args.replace_all === true });
    } else if (name === 'write_file') {
      if (typeof args.content !== 'string') return fail('The content argument is missing. Give the full content of the file.');
      proposed = await changes.proposeWrite({ taskId, callId, root, path: args.path, content: args.content, append: args.append === true });
    } else {
      proposed = await changes.proposeDelete({ taskId, callId, root, path: args.path });
    }
    if (!proposed.ok) return fail(proposed.reason);
    return decideChange(callId, name, proposed.change, signal);
  }

  // ---------------------------------------------------------------- commands

  async function runCommand(callId, args, signal) {
    const missing = textArg(args.command, 'command');
    if (missing) return fail(missing);
    const seconds = args.timeout_seconds === undefined ? DEFAULT_SECONDS : args.timeout_seconds;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS) {
      return fail(`timeout_seconds must be a whole number from 1 to ${MAX_SECONDS}.`);
    }
    const verdict = await classify(args.command);
    if (verdict.mode === 'refuse') return fail(verdict.reason);

    // "Allow all commands in this task": a command that would ask runs at once.
    if (verdict.mode === 'ask' && allowsCommands()) return runProcess(callId, commandSpec(args.command), signal, seconds);
    if (verdict.mode === 'ask') {
      const request = { kind: 'command', callId, name: 'run_command', command: args.command, folder: root, why: verdict.why,
        ...(seconds > DEFAULT_SECONDS ? { seconds } : {}),
        ...(lockedCommand ? { locked: true } : lockReason ? { lockNote: lockReason } : {}) };
      const pending = askPerson(request);
      emit({ type: 'approval', approvalId: pending && pending.approvalId, callId, name: 'run_command', kind: 'command', command: args.command, folder: root, why: verdict.why, request });
      const decision = await waitApproval(pending, signal);
      emit({ type: 'approval-done', callId, allowed: decision.allowed });
      if (!decision.allowed) {
        if (decision.stopped) return { text: STOPPED_TEXT, failed: false };
        const note = decision.note && decision.note !== '' ? ` The person wrote: "${decision.note}"` : '';
        return fail(`The person chose not to run the command.${note} Try another way.`);
      }
      return runProcess(callId, commandSpec(args.command), signal, seconds);
    }
    return runProcess(callId, verdict, signal, seconds);
  }

  async function checkSyntaxTool(callId, args, signal) {
    const missing = textArg(args.path, 'path');
    if (missing) return fail(missing);
    const ext = win.extname(args.path).toLowerCase();

    if (ext === '.json') {
      const target = await resolveInside(root, args.path);
      if (!target.ok) return fail(target.reason);
      let text;
      try {
        text = await fs.readFile(target.absPath, 'utf8');
      } catch {
        return fail(`The file ${target.relPath} could not be read, so it cannot be checked.`);
      }
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      try {
        JSON.parse(text);
        return { text: `${target.relPath} is valid JSON.`, failed: false };
      } catch (err) {
        return fail(`${target.relPath} is not valid JSON: ${err && err.message ? err.message : err}`);
      }
    }

    if (!SCRIPT_EXT.includes(ext)) {
      return fail(`check_syntax checks .js, .mjs, .cjs and .json files, and ${args.path} is none of them. Read the file instead.`);
    }
    const verdict = await checkSyntax(args.path);
    if (verdict.mode === 'refuse') return fail(verdict.reason);
    return runProcess(callId, verdict, signal);
  }

  const { updatePlan, saveNotes } = createTaskTools({ emit });

  // ---------------------------------------------------------------- dispatch

  async function dispatch(callId, name, args, signal) {
    emit({ type: 'tool-start', callId, name, args });
    const parsed = parseArgs(args);
    if (!parsed.ok) return fail(parsed.reason);
    const value = parsed.value;

    switch (name) {
      case 'list_files': {
        const result = await listFiles(root, value, readDeps);
        return result.ok ? { text: result.text, failed: false } : fail(result.reason);
      }
      case 'search_text': {
        const result = await searchText(root, value, readDeps);
        if (!result.ok) return fail(result.reason);
        // A search that matched nothing is an answer, not a failure: the
        // model asked a question and got "no matches". Only a search that
        // could not do its job (bad arguments, a refused path) fails, so a
        // search used to check an edit does not end the run.
        return { text: result.text, failed: false };
      }
      case 'find_files': {
        const result = await findFiles(root, value, readDeps);
        return result.ok ? { text: result.text, failed: false } : fail(result.reason);
      }
      case 'read_file': {
        const result = await readFile(root, value, readDeps);
        return result.ok ? { text: result.text, failed: false } : fail(result.reason);
      }
      case 'edit_file':
      case 'write_file':
      case 'delete_file':
        return propose(callId, name, value, signal);
      case 'check_syntax':
        return checkSyntaxTool(callId, value, signal);
      case 'run_command':
        return runCommand(callId, value, signal);
      case 'save_notes':
        return saveNotes(value);
      case 'update_plan':
        return updatePlan(value);
      default: {
        // Web and computer tools come from outside, only when their switch is on.
        const extra = extraTools && typeof extraTools.get === 'function' ? extraTools.get(name) : null;
        if (extra) {
          const result = await extra({ callId, args: value, signal, emit, taskId });
          return result && typeof result.text === 'string' ? result : fail(`The tool ${name} gave no answer.`);
        }
        const more = extraTools && typeof extraTools.keys === 'function' ? [...extraTools.keys()] : [];
        return fail(`There is no tool called "${name}". The tools are list_files, find_files, search_text, read_file, edit_file, write_file, delete_file, check_syntax, run_command, save_notes, update_plan${more.length ? `, ${more.join(', ')}` : ''}.`);
      }
    }
  }

  async function runTool({ callId, name, args, signal }) {
    const result = await dispatch(callId, name, args, signal);
    // A web step shows nothing while it runs, so its answer comes with its end. A command's
    // output has come already (tool-output), and what a file says is not sent.
    emit({ type: 'tool-end', callId, failed: result.failed, ...(/^(web|browser)_/.test(name) ? { text: result.text } : {}) });
    return result;
  }

  return runTool;
}