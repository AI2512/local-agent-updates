// seen.js — up to which version the person has seen what is new: app\seen.json in the
// app's data. It is written at the first start, so closing the app before reading does
// not lose the news, and a new person is not told about versions they never had.

import fs from 'node:fs';
import path from 'node:path';
import { isVersion, readState } from './store.js';

const win = path.win32;

// usedBefore: there are tasks already, so an app without this file was here before.
export function openSeen({ root, version, usedBefore }) {
  const file = win.join(root, 'seen.json');

  function write(next) {
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(`${file}.new`, JSON.stringify({ version: next }));
      fs.renameSync(`${file}.new`, file);
    } catch {
      // Then it is shown once more. That harms nobody.
    }
  }

  let from = null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).version;
    if (isVersion(saved)) from = saved;
  } catch {
    // No file yet, or a damaged one.
  }
  if (from === null) {
    // Read before the window works: "good" is still the version that ran before this one.
    from = readState(root).good || (usedBefore ? '0.0.0' : version);
    write(from);
  }

  return {
    from: () => from,
    done() {
      from = version;
      write(version);
    },
  };
}
