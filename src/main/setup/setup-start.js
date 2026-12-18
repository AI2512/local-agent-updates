// setup-start.js — "Set up Qwen" put together for main.js: the model's download, its
// start and switching models (setup.js does the work).

import { app, powerSaveBlocker } from 'electron';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createModelStopper } from './model-stopper.js';
import { createSetup } from './setup.js';

export async function startSetup({ dataDir, baseDir, controller, execFile, pickFolder }) {
  const { modelConnection } = controller;
  const stopModel = createModelStopper({ execFile });
  let awake = null;
  // The window checks download small files from this PC instead; never in the packaged app.
  const testCatalog = app.isPackaged ? '' : app.commandLine.getSwitchValue('setup-catalog');
  return createSetup({
    ...(testCatalog ? { catalog: JSON.parse(await fs.readFile(testCatalog, 'utf8')) } : {}),
    dataDir, execFile, totalmem: os.totalmem, fetch: (...args) => globalThis.fetch(...args), emit: controller.announce,
    connection: { ...modelConnection, stop: () => stopModel(modelConnection.url()) },
    pickFolder,
    libraries: path.win32.join(baseDir, 'runtime', 'msvc'),
    keepAwake: (on) => {
      if (awake !== null) powerSaveBlocker.stop(awake);
      awake = on ? powerSaveBlocker.start('prevent-app-suspension') : null;
    },
  });
}
