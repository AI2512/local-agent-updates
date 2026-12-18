// make-icon.mjs — draws the app icon and writes src/ui/assets/app.ico.
//
// No image files and no packages: the pixels are computed here, each size is
// encoded as a PNG with node:zlib, and the PNGs (32-bit with transparency) are
// wrapped in one ICO file. The mark is the pixel cat on a grid of 16 by 16: black,
// with a one-pixel line around him that keeps him visible on a dark taskbar.
//
// Run it directly (node scripts/make-icon.mjs) to write the icon, or import
// buildIco() and writeIconFile() from the packaging tests.

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];

// His colors, as in the window (tokens.css: --qwen, --qwen-rim, --qwen-eye), and the
// light tile he sits on on a phone (--canvas).
export const COLORS = { '#': [0x05, 0x04, 0x04], '+': [0x8d, 0x81, 0x7c], o: [0xff, 0xf6, 0xee] };
export const TILE = [0xfb, 0xf8, 0xf6];
export const CAT = [
  '.+..........+...',
  '+#+........+#+..',
  '+##+......+##+..',
  '+###++++++###+..',
  '+############+..',
  '+############+..',
  '+###o####o###+..',
  '+###o####o###++.',
  '+############+#+',
  '+############+#+',
  '+############+#+',
  '+#############+.',
  '+############+..',
  '.++##++++##++...',
  '..+##+..+##+....',
  '...++....++.....',
];

// ---------------------------------------------------------------- CRC-32

const TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

// The CRC-32 PNG and ZIP use (IEEE 802.3 polynomial, reflected).
export function crc32(buf) {
  let c = -1;
  for (const byte of buf) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// ---------------------------------------------------------------- PNG

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// One PNG chunk: length, type, data, and the CRC over type and data.
export function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// encodePng(width, height, rgba) — a full PNG of an RGBA buffer, 8-bit per
// channel with alpha (color type 6), filter 0 on every scanline.
export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: true color with alpha
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- drawing

// The rounded corner radius, as a fraction of the icon size.
const CORNER = 0.22;

function insideRoundedSquare(u, v) {
  const rx = Math.min(u, 1 - u);
  const ry = Math.min(v, 1 - v);
  if (rx >= CORNER || ry >= CORNER) return true;
  const dx = CORNER - rx;
  const dy = CORNER - ry;
  return dx * dx + dy * dy <= CORNER * CORNER;
}

const GRID = CAT.length;
const PART = 4; // each pixel looks at 4 by 4 places, for the sizes the grid does not fit into
const TILE_SHARE = 0.625; // how much of the tile he takes

function colorAt(u, v, tile) {
  const at = (n) => Math.floor((tile ? (n - 0.5) / TILE_SHARE + 0.5 : n) * GRID);
  const [x, y] = [at(u), at(v)];
  const own = CAT[y] && COLORS[CAT[y][x]];
  return own || (tile && insideRoundedSquare(u, v) ? TILE : null);
}

// drawIcon(size) — the RGBA buffer for one size: the cat, transparent around him, or
// with { tile: true } on a light tile with round corners.
export function drawIcon(size, { tile = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let seen = 0;
      for (let i = 0; i < PART * PART; i++) {
        const color = colorAt((x + ((i % PART) + 0.5) / PART) / size, (y + (Math.floor(i / PART) + 0.5) / PART) / size, tile);
        if (color === null) continue;
        seen += 1;
        color.forEach((c, n) => { sum[n] += c; });
      }
      if (seen > 0) rgba.set([...sum.map((c) => Math.round(c / seen)), Math.round((seen / (PART * PART)) * 255)], (y * size + x) * 4);
    }
  }
  return rgba;
}

// ---------------------------------------------------------------- ICO

// buildIco() — the PNGs in one ICO file: a 6-byte header, one 16-byte
// directory entry per image and the image data after it.
export function buildIco() {
  const images = ICON_SIZES.map((size) => ({ size, png: encodePng(size, size, drawIcon(size)) }));
  const headerSize = 6 + images.length * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = headerSize;
  images.forEach((img, i) => {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size; // width, 0 means 256
    entry[1] = img.size >= 256 ? 0 : img.size; // height
    entry[2] = 0; // palette colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(img.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entry.copy(header, 6 + i * 16);
    offset += img.png.length;
  });
  return Buffer.concat([header, ...images.map((img) => img.png)]);
}

export async function writeIconFile(dest) {
  await fs.writeFile(dest, buildIco());
  return dest;
}

// ---------------------------------------------------------------- main

const here = path.dirname(fileURLToPath(import.meta.url));
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const dest = path.join(here, '..', 'src', 'ui', 'assets', 'app.ico');
  await writeIconFile(dest);
  console.log(`Wrote ${dest}`);
}