// settings-dialog.test.js — Settings: the words at the top are true for every
// switch, a refused change goes back, and the browser has its real name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { accessText, extensionSteps } from '../src/ui/settings-access.js';
import { card, switchRow } from '../src/ui/settings-parts.js';
import { openPreferences } from '../src/core/preferences.js';
import { browserOfProgId, browserOfProgram, createBrowserName, ownerOf } from '../src/main/web/browser-name.js';

installDom();

test('what he may do right now, in plain words', () => {
  assert.equal(accessText({}, { ok: true }), 'Qwen can read and change files only in the folders you added. He asks before a command that could change something. He can\'t use the web or your mouse and keyboard.');
  assert.equal(accessText({ fullAccess: true, commandsWithoutAsking: true, webAccess: true, computerUse: true }, { ok: true }), 'Qwen can read files on the whole PC, but change them only in the folders you added. He runs commands without asking. He can use the web and your mouse and keyboard.');
  // Without the folder lock every command asks, whatever the switch says.
  assert.match(accessText({ commandsWithoutAsking: true, webAccess: true }, { ok: false }), /He asks before a command .* He can use the web, but not your mouse and keyboard\./);
});

test('a switch that could not be saved goes back', async () => {
  const page = new FakeElement('div');
  let answer = false;
  const { input } = switchRow(card(page), { name: 'Use the web', about: 'x', more: 'y', on: false, change: async () => answer });
  const flip = async () => { input.checked = !input.checked; for (const fn of input.listeners?.change || []) await fn({}); if (!input.listeners) input.dispatch?.('change'); await new Promise((r) => setTimeout(r, 0)); };
  await flip();
  assert.equal(input.checked, false);
  answer = true;
  await flip();
  assert.equal(input.checked, true);
  assert.equal(findAll(page, 'set-name')[0].textContent, 'Use the web');
});

test('the browser is called by its real name', async () => {
  assert.deepEqual(['ChromeHTML', 'MSEdgeHTM', 'VivaldiHTM.FP6P7', 'BraveHTML', 'OperaStable'].map((id) => browserOfProgId(id).name), ['Chrome', 'Edge', 'Vivaldi', 'Brave', 'Opera']);
  assert.equal(browserOfProgId('FirefoxURL-308046B0AF4A39CB'), null, 'Firefox cannot run the extension');
  assert.deepEqual(browserOfProgram('msedge.exe'), { name: 'Edge', page: 'edge://extensions' });
  const netstat = '  Proto  Local Address   Foreign Address  State  PID\r\n  TCP    127.0.0.1:18751   127.0.0.1:50123   ESTABLISHED  77\r\n  TCP    127.0.0.1:50123   127.0.0.1:18751   ESTABLISHED  4242\r\n';
  assert.equal(ownerOf(netstat, 50123, 18751), 4242);
  assert.equal(ownerOf(netstat, 50124, 18751), null);

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-browser-'));
  const execFile = (file, args, options, cb) => cb(null, file.endsWith('reg.exe') ? '    ProgId    REG_SZ    VivaldiHTM.FP6\r\n' : file.endsWith('netstat.exe') ? netstat : '"chrome.exe","4242","Console","1","90,000 K"\r\n');
  const name = createBrowserName({ dataDir, execFile, systemDir: 'C:\\x' });
  assert.equal(name.get(), null);
  await name.look();
  assert.equal(name.get().name, 'Vivaldi', 'the default browser until one connects');
  await name.connected(50123, 18751);
  assert.equal(name.get().name, 'Chrome', 'the one that is really connected');
  assert.equal(createBrowserName({ dataDir, execFile, systemDir: 'C:\\x' }).get().name, 'Chrome', 'and it is remembered');

  assert.equal(extensionSteps({ connected: false, browser: null }).open, 'Open the extensions page of your browser and turn on Developer mode.');
  assert.deepEqual(extensionSteps({ connected: true, browser: name.get() }), { state: 'Connected to Chrome', open: 'Open chrome://extensions in Chrome and turn on Developer mode.', page: 'chrome://extensions' });
});

test('"vivaldi" in the settings of version 1.0.0 means the person\'s browser', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-prefs-'));
  fs.writeFileSync(path.join(dataDir, 'preferences.json'), '{"webAccess":true,"browser":"vivaldi"}');
  const prefs = await openPreferences({ dataDir });
  assert.deepEqual([prefs.get().browser, prefs.get().webAccess, prefs.get().reviewWork], ['mine', true, true]);
});

test('no text for the person names one browser', () => {
  const files = ['src/ui/settings-access.js', 'src/ui/topbar.js', 'src/ui/settings-dialog.js', 'src/main/web/browser-bridge.js', 'src/core/web-format.js', 'extension/options.html', 'extension/manifest.json'];
  for (const file of files) {
    const text = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace('Chrome, Edge, Vivaldi, Brave, Opera', '');
    assert.doesNotMatch(text, /vivaldi/i, file);
  }
});
