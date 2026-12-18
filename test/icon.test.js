// icon.test.js — the icon bytes: the PNG encoder, the ICO wrapper and the
// drawing. Everything is parsed back: the signature, the chunks and their
// CRCs, the inflated pixel data, the directory entries and the colors.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  ICON_SIZES,
  CAT,
  COLORS,
  TILE,
  crc32,
  pngChunk,
  encodePng,
  drawIcon,
  buildIco,
  writeIconFile,
} from '../scripts/make-icon.mjs';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Parse a PNG back into its chunks and check every CRC.
function parsePng(buf) {
  assert.ok(buf.subarray(0, 8).equals(SIGNATURE), 'the PNG signature');
  let pos = 8;
  const chunks = [];
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + length);
    const crc = buf.readUInt32BE(pos + 8 + length);
    assert.equal(crc, crc32(buf.subarray(pos + 4, pos + 8 + length)), `CRC of the ${type} chunk`);
    chunks.push({ type, data });
    pos += 12 + length;
  }
  assert.equal(pos, buf.length, 'the chunks fill the file');
  return chunks;
}

function chunkOf(chunks, type) {
  const found = chunks.filter((c) => c.type === type);
  assert.equal(found.length, 1, `exactly one ${type} chunk`);
  return found[0].data;
}

test('crc32 matches the known check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('pngChunk writes length, type, data and the CRC over type and data', () => {
  const data = Buffer.from([1, 2, 3]);
  const chunk = pngChunk('tEXt', data);
  assert.equal(chunk.readUInt32BE(0), 3);
  assert.equal(chunk.toString('ascii', 4, 8), 'tEXt');
  assert.ok(chunk.subarray(8, 11).equals(data));
  assert.equal(chunk.readUInt32BE(11), crc32(Buffer.concat([Buffer.from('tEXt'), data])));
});

test('encodePng writes a valid RGBA PNG', () => {
  const rgba = Buffer.alloc(2 * 2 * 4);
  rgba.set([10, 20, 30, 255], 0);
  const png = encodePng(2, 2, rgba);
  const chunks = parsePng(png);
  assert.deepEqual(chunks.map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);

  const ihdr = chunkOf(chunks, 'IHDR');
  assert.equal(ihdr.readUInt32BE(0), 2);
  assert.equal(ihdr.readUInt32BE(4), 2);
  assert.equal(ihdr[8], 8, 'bit depth 8');
  assert.equal(ihdr[9], 6, 'color type 6 (RGBA)');

  const raw = zlib.inflateSync(chunkOf(chunks, 'IDAT'));
  assert.equal(raw.length, (2 * 4 + 1) * 2, 'one filter byte per scanline');
  assert.equal(raw[0], 0, 'filter 0');
  assert.deepEqual([...raw.subarray(1, 5)], [10, 20, 30, 255]);
  assert.equal(chunkOf(chunks, 'IEND').length, 0);
});

test('drawIcon paints the cat, and nothing around him', () => {
  const size = 16;
  const rgba = drawIcon(size);
  assert.equal(rgba.length, size * size * 4);
  const at = (x, y, from = rgba, n = size) => [...from.subarray((y * n + x) * 4, (y * n + x) * 4 + 4)];
  assert.deepEqual(at(0, 0), [0, 0, 0, 0], 'the corner is transparent');
  assert.deepEqual(at(1, 0), [...COLORS['+'], 255], 'the tip of his ear');
  assert.deepEqual(at(6, 9), [...COLORS['#'], 255], 'his body');
  assert.deepEqual([at(4, 6), at(9, 7)], [[...COLORS.o, 255], [...COLORS.o, 255]], 'both eyes');
  assert.ok(CAT.length === 16 && CAT.every((row) => row.length === 16));
  const tile = drawIcon(64, { tile: true });
  assert.deepEqual(at(32, 2, tile, 64), [...TILE, 255], 'a phone shows him on a light tile');
  assert.deepEqual(at(0, 0, tile, 64), [0, 0, 0, 0], 'with round corners');
});

test('the icon of the app is the one this draws', async () => {
  const ico = await fs.readFile(new URL('../src/ui/assets/app.ico', import.meta.url));
  const pngAt = (n) => ico.subarray(ico.readUInt32LE(6 + n * 16 + 12), ico.readUInt32LE(6 + n * 16 + 12) + ico.readUInt32LE(6 + n * 16 + 8));
  const raw = zlib.inflateSync(chunkOf(parsePng(pngAt(0)), 'IDAT'));
  const mine = zlib.inflateSync(chunkOf(parsePng(encodePng(16, 16, drawIcon(16))), 'IDAT'));
  assert.ok(raw.equals(mine));
});

test('buildIco holds every size with correct directory entries', () => {
  assert.deepEqual(ICON_SIZES, [16, 24, 32, 48, 64, 128, 256]);
  const ico = buildIco();
  assert.equal(ico.readUInt16LE(0), 0, 'reserved');
  assert.equal(ico.readUInt16LE(2), 1, 'type: icon');
  assert.equal(ico.readUInt16LE(4), ICON_SIZES.length);

  const headerSize = 6 + ICON_SIZES.length * 16;
  let offset = headerSize;
  ICON_SIZES.forEach((size, i) => {
    const entry = ico.subarray(6 + i * 16, 6 + (i + 1) * 16);
    const widthByte = size >= 256 ? 0 : size;
    assert.equal(entry[0], widthByte, `width of the ${size} image`);
    assert.equal(entry[1], widthByte, `height of the ${size} image`);
    assert.equal(entry[2], 0);
    assert.equal(entry.readUInt16LE(4), 1, 'planes');
    assert.equal(entry.readUInt16LE(6), 32, '32 bits per pixel');
    assert.equal(entry.readUInt32LE(12), offset, `offset of the ${size} image`);

    const pngLength = entry.readUInt32LE(8);
    const png = ico.subarray(offset, offset + pngLength);
    const chunks = parsePng(png);
    const ihdr = chunkOf(chunks, 'IHDR');
    assert.equal(ihdr.readUInt32BE(0), size, `the ${size} image is ${size} wide`);
    assert.equal(ihdr.readUInt32BE(4), size, `the ${size} image is ${size} tall`);
    const raw = zlib.inflateSync(chunkOf(chunks, 'IDAT'));
    assert.equal(raw.length, (size * 4 + 1) * size, `the ${size} image has ${size} rows`);
    offset += pngLength;
  });
  assert.equal(offset, ico.length, 'the images end the file');
});

test('the ICO images carry the drawn pixels', () => {
  const ico = buildIco();
  // The first entry is the 16 pixel image.
  const pngLength = ico.readUInt32LE(6 + 8);
  const offset = ico.readUInt32LE(6 + 12);
  const png = ico.subarray(offset, offset + pngLength);
  const raw = zlib.inflateSync(chunkOf(parsePng(png), 'IDAT'));
  const size = 16;
  const stride = size * 4 + 1;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    raw.copy(rgba, y * size * 4, y * stride + 1, y * stride + 1 + size * 4);
  }
  assert.ok(rgba.equals(drawIcon(size)), 'the file holds exactly the drawn icon');
});

test('writeIconFile writes the same bytes the ICO holds', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'icon-'));
  const dest = path.join(dir, 'app.ico');
  await writeIconFile(dest);
  const written = await fs.readFile(dest);
  assert.ok(written.equals(buildIco()));
});