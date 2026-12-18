// boot.js — the first file of the app: it starts the newest version that works.
//
// The installed version is always here. A downloaded one lies in the app's data
// (main/update/store.js). If a new version does not get its window open, this goes
// back to the one before it by itself. An update never replaces this file, so it
// stays small.

import { app } from 'electron';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseVersion, markBad } from './main/update/store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const installed = createRequire(import.meta.url)('../package.json').version;
const root = path.join(app.getPath('userData'), 'app');

// A second start only brings the first window to the front (or closes it, for the
// installer). It must not count as a start of a new version.
if (!app.requestSingleInstanceLock() || process.argv.includes('--quit')) app.quit();
else {
  const { version, dir } = chooseVersion({ root, installed });
  if (dir === null) await import('./main/main.js');
  else {
    try {
      await import(pathToFileURL(path.join(dir, 'src', 'main', 'main.js')).href);
    } catch (err) {
      console.error(`Version ${version} could not be loaded:`, err);
      markBad(root, version);
      app.relaunch();
      app.exit(0);
    }
  }
}
