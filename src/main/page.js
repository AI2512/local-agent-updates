// page.js — the app's own page.
//
// Every message from the window must come from the app's own page and nowhere
// else. The page's script calls getState as soon as it runs, which is before
// the load finishes, so the expected URL is known from the file itself before
// the window loads it — it does not wait for did-finish-load.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The URL of the app's page, known before the window loads it.
export function appPageUrl(uiFile) {
  return pathToFileURL(path.resolve(uiFile)).href;
}

// True when the message came from the app's own page and nowhere else.
export function fromAppPage(appUrl, senderUrl) {
  return appUrl !== null && typeof senderUrl === 'string' && senderUrl === appUrl;
}