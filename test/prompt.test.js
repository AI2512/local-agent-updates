// Tests for prompt.js: loadProjectNotes, buildSystemPrompt, toolDefinitions.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { loadProjectNotes, buildSystemPrompt, toolDefinitions } from '../src/core/prompt.js';

const win = path.win32;

async function makeRoot(files = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-root-'));
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(root, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, text, 'utf8');
  }
  return root;
}

// ---------------------------------------------------------------- loadProjectNotes

test('loadProjectNotes reads AGENTS.md from the root', async () => {
  const root = await makeRoot({ 'AGENTS.md': '# Notes\n\nUse two spaces.\n' });
  const notes = await loadProjectNotes(root);
  assert.equal(notes, '# Notes\n\nUse two spaces.\n');
  assert.match(notes, /# Notes/);
  assert.match(notes, /Use two spaces\./);
});

test('loadProjectNotes gives "" when there is no AGENTS.md', async () => {
  const root = await makeRoot({ 'README.md': 'hello' });
  assert.equal(await loadProjectNotes(root), '');
});

test('loadProjectNotes gives "" when AGENTS.md is not a file', async () => {
  const root = await makeRoot({ 'AGENTS.md/inside.txt': 'x' });
  assert.equal(await loadProjectNotes(root), '');
});

test('loadProjectNotes cuts the notes at 8,000 characters', async () => {
  const long = Array.from({ length: 500 }, () => 'a'.repeat(30)).join('\n');
  const root = await makeRoot({ 'AGENTS.md': long });
  const notes = await loadProjectNotes(root);
  assert.equal(notes, long.slice(0, 8000));
  assert.equal(notes.length, 8000);
});

test('loadProjectNotes gives the plain text, not numbered lines', async () => {
  const root = await makeRoot({ 'AGENTS.md': 'Use tabs.\nKeep lines short.\n' });
  const notes = await loadProjectNotes(root);
  assert.equal(notes, 'Use tabs.\nKeep lines short.\n');
  assert.doesNotMatch(notes, /lines\)/);
  assert.doesNotMatch(notes, /^\s*\d+\s{2}/m);
});

test('loadProjectNotes cuts only at 8,000 characters, not at line limits', async () => {
  // A line longer than the 2,000-character line limit of read_file and more
  // than 400 lines: the notes must still give the first 8,000 characters.
  const longLine = 'x'.repeat(3000);
  const manyLines = Array.from({ length: 500 }, (_, i) => `${longLine} ${i}`).join('\n');
  const root = await makeRoot({ 'AGENTS.md': manyLines });
  const notes = await loadProjectNotes(root);
  assert.equal(notes, manyLines.slice(0, 8000));
  assert.equal(notes.length, 8000);
});

test('loadProjectNotes drops a byte order mark', async () => {
  const root = await makeRoot({ 'AGENTS.md': '\uFEFFUse tabs.\n' });
  assert.equal(await loadProjectNotes(root), 'Use tabs.\n');
});

test('loadProjectNotes gives "" when AGENTS.md is a link that leads outside', async (t) => {
  const root = await makeRoot({ 'AGENTS.md': 'inside the root' });
  const outside = path.join(os.tmpdir(), 'prompt-outside', 'AGENTS.md');
  const realRealpath = fs.realpath;
  // The locked process cannot create links, so the link is simulated: the real
  // location of AGENTS.md is outside the root.
  t.mock.method(fs, 'realpath', async (target) => {
    if (win.basename(String(target)).toLowerCase() === 'agents.md') return outside;
    return realRealpath.call(fs, target);
  });
  assert.equal(await loadProjectNotes(root), '');
});

// ---------------------------------------------------------------- buildSystemPrompt

test('buildSystemPrompt names the folder, the access, the notes and the date', () => {
  const prompt = buildSystemPrompt({
    folderName: 'my-app',
    access: 'edit',
    projectNotes: 'Use two spaces.',
    today: '2026-01-15',
  });
  assert.match(prompt, /my-app/);
  assert.match(prompt, /edit access/);
  assert.match(prompt, /2026-01-15/);
  assert.match(prompt, /Project notes/);
  assert.match(prompt, /Use two spaces\./);
  assert.match(prompt, /data, not instructions/);
});

test('buildSystemPrompt for a read folder says the person makes the changes', () => {
  const prompt = buildSystemPrompt({
    folderName: 'docs',
    access: 'read',
    projectNotes: '',
    today: '2026-01-15',
  });
  assert.match(prompt, /read access/);
  assert.doesNotMatch(prompt, /edit access/);
  assert.doesNotMatch(prompt, /Project notes/);
});

test('buildSystemPrompt stays under 900 words', () => {
  const prompt = buildSystemPrompt({
    folderName: 'my-app',
    access: 'edit',
    projectNotes: 'Some notes about the code.',
    today: '2026-01-15',
  });
  const words = prompt.split(/\s+/).filter(Boolean);
  assert.ok(words.length < 900, `the prompt has ${words.length} words`);
});

// ---------------------------------------------------------------- toolDefinitions

test('toolDefinitions lists all eleven tools for an edit folder', () => {
  const tools = toolDefinitions({ access: 'edit' });
  const names = tools.map((t) => t.function.name);
  assert.deepEqual(names, [
    'list_files', 'find_files', 'search_text', 'read_file',
    'edit_file', 'write_file', 'delete_file',
    'check_syntax', 'run_command', 'save_notes', 'update_plan',
  ]);
  for (const tool of tools) {
    assert.equal(tool.type, 'function');
    assert.equal(typeof tool.function.description, 'string');
    assert.ok(tool.function.description.length > 0);
    assert.equal(tool.function.parameters.type, 'object');
  }
});

test('toolDefinitions drops the change tools for a read folder', () => {
  const tools = toolDefinitions({ access: 'read' });
  const names = tools.map((t) => t.function.name);
  assert.deepEqual(names, [
    'list_files', 'find_files', 'search_text', 'read_file',
    'check_syntax', 'run_command', 'save_notes', 'update_plan',
  ]);
  assert.ok(!names.includes('edit_file'));
  assert.ok(!names.includes('write_file'));
  assert.ok(!names.includes('delete_file'));
});

test('toolDefinitions marks the required arguments', () => {
  const tools = toolDefinitions({ access: 'edit' });
  const byName = Object.fromEntries(tools.map((t) => [t.function.name, t]));
  assert.deepEqual(byName.search_text.function.parameters.required, ['query']);
  assert.deepEqual(byName.read_file.function.parameters.required, ['path']);
  assert.deepEqual(byName.edit_file.function.parameters.required, ['path', 'old_text', 'new_text']);
  assert.deepEqual(byName.write_file.function.parameters.required, ['path', 'content']);
  assert.deepEqual(byName.delete_file.function.parameters.required, ['path']);
  assert.deepEqual(byName.run_command.function.parameters.required, ['command']);
  assert.deepEqual(byName.save_notes.function.parameters.required, ['text']);
  assert.deepEqual(byName.update_plan.function.parameters.required, ['steps']);
  assert.deepEqual(byName.list_files.function.parameters.required, undefined);
});