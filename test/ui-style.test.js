// ui-style.test.js — the shape of the stylesheets: every file stays under
// about 350 lines, no color value lives outside tokens.css, the dialog lives
// in dialog.css, the closed tool details stay closed and the Send button is
// tonal until it is the one ink action of the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const uiDir = fileURLToPath(new URL('../src/ui/', import.meta.url));

async function read(name) {
  return fs.readFile(`${uiDir}${name}`, 'utf8');
}

test('every stylesheet stays under 350 lines', async () => {
  for (const name of ['tokens.css', 'styles.css', 'conversation.css', 'message.css', 'diff.css', 'workspace.css', 'plan.css', 'scrollbars.css', 'dialog.css', 'activity.css', 'character.css', 'setup.css', 'night.css', 'search.css', 'home.css', 'frame.css', 'target.css', 'matrix.css', 'motion.css']) {
    const lines = (await read(name)).split('\n').length;
    assert.ok(lines < 350, `${name} has ${lines} lines`);
  }
});

test('no color value outside tokens.css', async () => {
  const hex = /#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z])/;
  for (const name of ['styles.css', 'conversation.css', 'message.css', 'diff.css', 'workspace.css', 'plan.css', 'scrollbars.css', 'dialog.css', 'activity.css', 'character.css', 'setup.css', 'night.css', 'search.css', 'home.css', 'frame.css', 'target.css', 'matrix.css', 'motion.css']) {
    const text = await read(name);
    assert.ok(!/rgba?\(/.test(text), `${name} contains an rgb() value`);
    assert.ok(!hex.test(text), `${name} contains a hex color`);
  }
});

test('tokens.css defines the scrim in both modes and in the hacker look', async () => {
  const text = await read('tokens.css');
  assert.equal(text.split('--scrim:').length - 1, 3, 'one scrim per look');
  assert.match(text, /--scrim: rgb\(34 29 27 \/ 0\.35\);/);
  assert.match(text, /--scrim: rgb\(0 0 0 \/ 0\.45\);/);
});

test('the dialog lives in dialog.css and uses the scrim token', async () => {
  const dialog = await read('dialog.css');
  assert.match(dialog, /#dialog-backdrop/);
  assert.match(dialog, /background: var\(--scrim\);/);
  const styles = await read('styles.css');
  assert.ok(!styles.includes('#dialog-backdrop'), 'styles.css no longer holds the dialog');
  const html = await read('index.html');
  assert.match(html, /<link rel="stylesheet" href="dialog.css">/);
});

test('closed tool details stay closed', async () => {
  const css = await read('conversation.css');
  assert.match(css, /\.tool-details\[hidden\] \{ display: none; \}/);
});

test('the Send button is tonal until it is the one ink action', async () => {
  const css = await read('workspace.css');
  assert.match(css, /#send-btn \{[^}]*background: var\(--soft\);/);
  assert.match(css, /#send-btn\.send-ink \{ background: var\(--ink\); color: var\(--on-ink\); \}/);
  assert.match(css, /#send-btn\.stop\.stop-ink \{ background: var\(--ink\); color: var\(--on-ink\); \}/);
});

test('spacing values stay on the DESIGN.md scale', async () => {
  // DESIGN.md: "Space: 4, 8, 12, 16, 20, 24, 28, 32px." A 1px or 2px value is
  // a hairline offset, not spacing, so it stays allowed.
  const allowed = new Set(['0', '1', '2', '4', '8', '12', '16', '20', '24', '28', '32']);
  const spacingProp = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left))?$/;
  const declaration = /([a-z-]+)\s*:\s*([^;}]+)[;}]/g;
  for (const name of ['tokens.css', 'styles.css', 'conversation.css', 'message.css', 'diff.css', 'workspace.css', 'plan.css', 'scrollbars.css', 'dialog.css', 'activity.css', 'character.css', 'setup.css', 'night.css', 'search.css', 'home.css', 'frame.css', 'target.css', 'matrix.css', 'motion.css']) {
    const text = await read(name);
    for (const match of text.matchAll(declaration)) {
      if (!spacingProp.test(match[1])) continue;
      const value = match[2].trim();
      if (value === 'auto' || value.includes('calc(')) continue;
      for (const px of value.matchAll(/-?\d+(?:\.\d+)?px/g)) {
        // A negative value is the same offset in the other direction, so the
        // scale applies to its size.
        const number = px[0].slice(0, -2).replace('-', '');
        assert.ok(allowed.has(number), `${name}: ${match[1]}: ${value} is off the scale`);
      }
    }
  }
});

test('the diff lives in diff.css and the page links it', async () => {
  const css = await read('diff.css');
  assert.match(css, /\.diff \{/);
  assert.match(css, /\.diff-toggle \{/);
  const html = await read('index.html');
  assert.match(html, /<link rel="stylesheet" href="diff.css">/);
});

test('a command is shown in full, wrapped and never cut', async () => {
  const css = await read('conversation.css');
  assert.match(css, /\.approval-title \{[^}]*white-space: pre-wrap;/);
  assert.match(css, /\.code-pre \{[^}]*white-space: pre-wrap;/);
  assert.ok(!/\.approval-title \{[^}]*text-overflow/.test(css), 'the title is not cut with an ellipsis');
});

test('focus is visible and motion is limited to opening and closing', async () => {
  const css = await read('styles.css');
  assert.match(css, /:focus-visible \{[^}]*outline: 2px solid var\(--ink\);/);
  // Transitions and the dialog animation live inside a no-preference block,
  // so reduced motion turns them off, and none lasts over 150ms.
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.match(block, /transition: background-color 120ms/);
  assert.match(block, /animation: dialog-open 150ms/);
  for (const match of css.matchAll(/(\d+)ms/g)) {
    assert.ok(Number(match[1]) <= 150, `a timing of ${match[1]}ms is over 150ms`);
  }
});

test('the app grid has no fixed minimum width, so 200% zoom fits', async () => {
  // At 200% zoom the page is 700px wide; a min-width on #app would make the
  // page scroll sideways.
  const styles = await read('styles.css');
  const rule = /#app \{[^}]*\}/.exec(styles);
  assert.ok(rule, 'the #app rule exists');
  assert.ok(!rule[0].includes('min-width'), '#app has no min-width');
});

test('the message box has a visible focus outline', async () => {
  // #composer-input carries outline: none, which would also kill the global
  // :focus-visible outline, so it gets the same outline back on focus.
  const css = await read('workspace.css');
  assert.match(css, /#composer-input:focus-visible \{[^}]*outline: 2px solid var\(--ink\);/);
});

test('every movement in motion.css is off with reduced motion and short unless it repeats', async () => {
  const css = (await read('motion.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(start > 0);
  assert.ok(!/\b(animation|transition)\s*:/.test(css.slice(0, start)), 'nothing moves outside the no-preference block');
  for (const line of css.split('\n')) {
    if (line.includes('infinite')) {
      assert.match(line, /steps\(/, `a repeating mark must step, not redraw every frame: ${line.trim()}`);
      continue;
    }
    if (line.includes('animation-delay')) continue;
    if (/\b1000ms linear;/.test(line)) continue; // a bar that gets one share a second runs evenly
    for (const match of line.matchAll(/(\d+)ms/g)) assert.ok(Number(match[1]) <= 600, `${match[1]}ms is too long: ${line.trim()}`);
  }
  const html = await read('index.html');
  assert.match(html, /<link rel="stylesheet" href="motion.css">/);
});
