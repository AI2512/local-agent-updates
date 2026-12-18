// page.js — the app's own page check.
//
// The page's script calls getState as soon as it runs, before the load
// finishes, so the expected URL must be known from the file itself. These
// tests check that the URL is derived from the file path and that only that
// exact URL is accepted.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPageUrl, fromAppPage } from '../src/main/page.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const uiFile = path.join(here, '..', 'src', 'ui', 'index.html');

test('appPageUrl is the file URL of the page, known before the load', () => {
  const url = appPageUrl(uiFile);
  assert.equal(typeof url, 'string');
  assert.ok(url.startsWith('file:///'), `expected a file URL, got ${url}`);
  assert.ok(url.endsWith('index.html'), `expected the page file, got ${url}`);
  // A path with a ".." segment gives the same URL as the clean path.
  assert.equal(appPageUrl(path.join(uiFile, '..', 'index.html')), url);
  // The URL is stable, so a message checked later still matches.
  assert.equal(appPageUrl(uiFile), url);
});

test('fromAppPage accepts only the app page', () => {
  const url = appPageUrl(uiFile);
  assert.equal(fromAppPage(url, url), true);
  assert.equal(fromAppPage(url, url + '?x'), false);
  assert.equal(fromAppPage(url, 'file:///C:/Windows/index.html'), false);
  assert.equal(fromAppPage(url, 'about:blank'), false);
  assert.equal(fromAppPage(url, undefined), false);
  assert.equal(fromAppPage(url, null), false);
  assert.equal(fromAppPage(url, 42), false);
  // Before the window exists there is no expected URL, so nothing is accepted.
  assert.equal(fromAppPage(null, url), false);
  assert.equal(fromAppPage(null, undefined), false);
});