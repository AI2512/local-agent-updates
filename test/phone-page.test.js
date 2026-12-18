// phone-page.test.js — the phone shows the window's own code (src/ui) on its own
// page. Everything that code looks for must be there, or the page stays empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const src = path.resolve(import.meta.dirname, '..', 'src');
const read = (...p) => fs.readFile(path.join(src, ...p), 'utf8');
// The window's own frame (src/main/frame.js): a phone has none.
const PC_ONLY_IDS = new Set(['side-head']);
const PC_ONLY_STYLES = new Set(['frame.css']);
const idsIn = (html) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

test('the phone page has every element the code looks for', async () => {
  const phone = idsIn(await read('remote-ui', 'index.html'));
  const pc = idsIn(await read('ui', 'index.html'));
  for (const name of (await fs.readdir(path.join(src, 'ui'))).filter((n) => n.endsWith('.js'))) {
    const code = await read('ui', name);
    for (const m of code.matchAll(/(?:\$|getElementById)\('([a-z-]+)'\)/g)) {
      if (code.includes(`.id = '${m[1]}'`)) continue; // it makes this one itself
      assert.ok(pc.has(m[1]), `${name} looks for #${m[1]}, which the window does not have`);
      if (!PC_ONLY_IDS.has(m[1])) assert.ok(phone.has(m[1]), `${name} looks for #${m[1]}, which the phone page does not have`);
    }
  }
});

test('the phone page has every stylesheet of the window, and its thinking depths', async () => {
  const phone = await read('remote-ui', 'index.html');
  const pc = await read('ui', 'index.html');
  for (const m of pc.matchAll(/href="([a-z-]+\.css)"/g)) if (!PC_ONLY_STYLES.has(m[1])) assert.ok(phone.includes(`"/ui/${m[1]}"`), `${m[1]} is missing on the phone`);
  const depths = (html) => [...html.matchAll(/<option value="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(depths(phone), depths(pc));
});

test('the phone can ask for everything the window asks for, except what only the PC may do', async () => {
  const { PC_ONLY } = await import('../src/main/actions.js');
  const names = (text) => new Set([...text.matchAll(/call\('([A-Za-z]+)'/g)].map((m) => m[1]));
  const phone = names(await read('remote-ui', 'remote-agent.js'));
  for (const name of names(await read('main', 'preload.cjs'))) {
    if (!PC_ONLY.has(name)) assert.ok(phone.has(name), `the phone has no ${name}`);
  }
});
