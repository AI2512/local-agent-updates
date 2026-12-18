// downloads.js: puts a finished download into the task's folder.
//
// Downloads land in <folder>\downloads\, with " (1)", " (2)" ... added when the
// name is taken. The file is copied, not renamed: a rename keeps the old
// security label (so a command under the folder lock could not change the
// file) and cannot cross drives. The original is deleted after the copy.

import fs from 'node:fs';
import path from 'node:path';

const win = path.win32;

export function safeName(name) {
  const base = win.basename(String(name || 'download')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  return base === '' ? 'download' : base.slice(0, 120);
}

// -> { ok: true, relPath } or { ok: false, reason }
export function deliverDownload(source, folderPath, name) {
  const clean = safeName(name);
  const dir = win.join(folderPath, 'downloads');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const ext = win.extname(clean);
    const stem = clean.slice(0, clean.length - ext.length);
    let target = win.join(dir, clean);
    for (let i = 1; fs.existsSync(target); i++) {
      if (i > 999) return { ok: false, reason: `too many files named ${clean} in downloads` };
      target = win.join(dir, `${stem} (${i})${ext}`);
    }
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    try {
      fs.unlinkSync(source);
    } catch {
      // The copy is what counts; a leftover staged file is harmless.
    }
    return { ok: true, relPath: win.join('downloads', win.basename(target)) };
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : String(err) };
  }
}
