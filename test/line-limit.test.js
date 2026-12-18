// line-limit.test.js — the size rule: every file under src/ stays under
// about 350 lines, and a file that grows past that is split by
// responsibility. Stage 11 split context.js, files.js, changes.js,
// commands.js and controller.js, and moved the top bar and the message box
// out of app.js and the flash sync out of main.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

async function jsFiles(dir) {
  const found = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...await jsFiles(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.cjs')) {
      found.push(full);
    }
  }
  return found;
}

test('every file under src/ stays under 350 lines', async () => {
  const files = await jsFiles(SRC);
  assert.ok(files.length > 20, `expected the whole source tree, found ${files.length} files`);
  for (const file of files) {
    const text = await fs.readFile(file, 'utf8');
    const lines = text.split('\n').length;
    const name = path.relative(SRC, file).split(path.sep).join('/');
    assert.ok(lines < 350, `${name} has ${lines} lines`);
  }
});

test('app.js no longer holds the top bar or the message box itself', async () => {
  const text = await fs.readFile(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  assert.match(text, /from '\.\/topbar\.js'/);
  assert.match(text, /from '\.\/composer-panel\.js'/);
  assert.ok(!text.includes('function renderTopbar'), 'renderTopbar lives in topbar.js');
  assert.ok(!text.includes('async function submit'), 'submit lives in composer-panel.js');
});