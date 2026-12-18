// picture-tool.js — view_image: Qwen looks at a picture file of the project, for
// example a screenshot of the game or a texture. An extension for the task
// runner (task-extras.js), always on. The path goes through the same rules as
// read_file: inside the folder, or anywhere the read guard allows with full
// access. The picture is made at most 1280 pixels wide or high before he sees it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveInside, resolveReadable } from '../core/paths.js';
import { sizeText } from '../core/find-files.js';

const MAX_SIDE = 1280;
const MAX_BYTES = 40 * 1024 * 1024;
const KINDS = ['.png', '.jpg', '.jpeg'];

const fail = (text) => ({ text, failed: true });

// openImage(buffer) is Electron's nativeImage.createFromBuffer.
export function createPictureExtension({ openImage, readGuard = null, canSee = async () => true }) {
  async function view(args, { folder, fullAccess }) {
    if (typeof args.path !== 'string' || args.path.trim() === '') return fail('The path argument is missing. Give the picture, for example "screenshots/menu.png".');
    const target = await (fullAccess ? resolveReadable(folder.path, args.path, readGuard) : resolveInside(folder.path, args.path));
    if (!target.ok) return fail(target.reason);
    if (!KINDS.includes(path.win32.extname(target.absPath).toLowerCase())) {
      return fail(`view_image shows .png and .jpg files, and ${target.relPath} is neither. Convert it to a .png first, for example with a short Python script.`);
    }
    let info = null;
    let bytes = null;
    try {
      info = await fs.stat(target.absPath);
      if (info.isFile() && info.size <= MAX_BYTES) bytes = await fs.readFile(target.absPath);
    } catch {
      return fail(`The picture ${target.relPath} does not exist or could not be read. Use find_files to look for it.`);
    }
    if (bytes === null) return fail(info.isFile() ? `The picture ${target.relPath} is over 40 MB. Make a smaller copy first.` : `The path ${target.relPath} is a folder, not a picture.`);
    if (!(await canSee())) return fail('Qwen4 was started without its vision file, so pictures cannot be shown. Go on without looking at it, and say so in your answer.');
    let image = openImage(bytes);
    if (!image || image.isEmpty()) return fail(`The file ${target.relPath} is not a picture that can be opened. It may be damaged or have the wrong ending.`);
    const { width, height } = image.getSize();
    if (Math.max(width, height) > MAX_SIDE) image = image.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
    // Small pictures stay exact (PNG); large ones become a JPEG to keep the task's file small.
    const small = width * height <= 512 * 512;
    const url = small
      ? `data:image/png;base64,${image.toPNG().toString('base64')}`
      : `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}`;
    return { text: `The picture ${target.relPath} (${width} x ${height} pixels, ${sizeText(info.size)}) follows.`, failed: false, images: [url] };
  }

  return {
    enabled: () => true,
    rule: () => 'You can see pictures: view_image shows a .png or .jpg file of the project, for example a screenshot your code saved. Look at the result when you change something that can be seen, instead of assuming it is right.',
    definitions: (prefs) => [{
      type: 'function',
      function: {
        name: 'view_image',
        description: 'Look at a picture file (.png or .jpg), for example a screenshot or a texture.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: prefs && prefs.fullAccess && readGuard
                ? 'The picture: relative to the folder, or an absolute path anywhere on this PC.'
                : 'The picture, relative to the folder, for example "screenshots/menu.png".',
            },
          },
          required: ['path'],
        },
      },
    }],
    tools: ({ folder, prefs }) => new Map([
      ['view_image', ({ args }) => view(args || {}, { folder, fullAccess: Boolean(prefs && prefs.fullAccess && readGuard) })],
    ]),
  };
}
