// qr.test.js — QR code encoder. Checks the ISO/IEC 18004 tables against
// each other, the version choice, the function patterns, the format and
// version information, and reads symbols back with a small decoder that is
// written separately from the encoder: it undoes the mask, reads the
// zigzag, de-interleaves the blocks, checks every Reed–Solomon block and
// parses the byte-mode segment.

import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrSvg } from '../src/core/qr.js';
import {
  ECC_CODEWORDS_PER_BLOCK, NUM_ECC_BLOCKS, alignmentPositions, dataCodewords, rawDataModules,
} from '../src/core/qr-tables.js';

const LEVELS = ['L', 'M', 'Q', 'H'];

// ISO/IEC 18004 table 7: data codewords per version at L, M, Q and H.
const DATA_CODEWORDS = [null,
  [19, 16, 13, 9], [34, 28, 22, 16], [55, 44, 34, 26], [80, 64, 48, 36],
  [108, 86, 62, 46], [136, 108, 76, 60], [156, 124, 88, 66], [194, 154, 110, 86],
  [232, 182, 132, 100], [274, 216, 154, 122], [324, 254, 180, 140], [370, 290, 206, 158],
  [428, 334, 244, 180], [461, 365, 261, 197], [523, 415, 295, 223], [589, 453, 325, 253],
  [647, 507, 367, 283], [721, 563, 397, 313], [795, 627, 445, 341], [861, 669, 485, 385],
  [932, 714, 512, 406], [1006, 782, 568, 442], [1094, 860, 614, 464], [1174, 914, 664, 514],
  [1276, 1000, 718, 538], [1370, 1062, 754, 596], [1468, 1128, 808, 628], [1531, 1193, 871, 661],
  [1631, 1267, 911, 701], [1735, 1373, 985, 745], [1843, 1455, 1033, 793], [1955, 1541, 1115, 845],
  [2071, 1631, 1171, 901], [2191, 1725, 1231, 961], [2306, 1812, 1286, 986], [2434, 1914, 1354, 1054],
  [2566, 1992, 1426, 1096], [2702, 2102, 1502, 1142], [2812, 2216, 1582, 1222], [2956, 2334, 1666, 1276],
];

// ISO/IEC 18004 table 1: remainder bits after the last codeword.
function remainderBits(version) {
  if (version === 1 || (version >= 7 && version <= 13) || version >= 35) return 0;
  if (version <= 6) return 7;
  if (version <= 20 || version >= 28) return 3;
  return 4;
}

// ISO/IEC 18004 annex E: alignment pattern centre coordinates.
const ALIGNMENT = [null, [],
  [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
  [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82],
  [6, 30, 58, 86], [6, 34, 62, 90],
  [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
];

// ISO/IEC 18004 annex C: the 15-bit format information, already masked,
// for masks 0–7 at each level.
const FORMAT_STRINGS = {
  L: ['111011111000100', '111001011110011', '111110110101010', '111100010011101',
    '110011000101111', '110001100011000', '110110001000001', '110100101110110'],
  M: ['101010000010010', '101000100100101', '101111001111100', '101101101001011',
    '100010111111001', '100000011001110', '100111110010111', '100101010100000'],
  Q: ['011010101011111', '011000001101000', '011111100110001', '011101000000110',
    '010010010110100', '010000110000011', '010111011011010', '010101111101101'],
  H: ['001011010001001', '001001110111110', '001110011100111', '001100111010000',
    '000011101100010', '000001001010101', '000110100001100', '000100000111011'],
};

// ISO/IEC 18004 annex D: version information for a few versions.
const VERSION_STRINGS = {
  7: '000111110010010100',
  8: '001000010110111100',
  21: '010101011010000011',
  40: '101000110001101001',
};

// ---- helpers for the independent decoder ----

const MASK_CONDITIONS = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

// Remainder of a bit polynomial divided by another (long division).
function polyMod(value, generator) {
  const degree = 31 - Math.clz32(generator);
  for (let bit = 31 - Math.clz32(value); bit >= degree; bit--) {
    if ((value >>> bit) & 1) value ^= generator << (bit - degree);
  }
  return value;
}

// GF(256) multiply by shift-and-add, without log tables.
function gfMulSlow(a, b) {
  let product = 0;
  while (b > 0) {
    if (b & 1) product ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11D;
    b >>= 1;
  }
  return product;
}

function byteCapacity(version, ecl) {
  const data = DATA_CODEWORDS[version][LEVELS.indexOf(ecl)];
  return Math.floor((data * 8 - 4 - (version < 10 ? 8 : 16)) / 8);
}

function versionOf(size) {
  return (size - 17) / 4;
}

// Function modules of a version, drawn as rectangles from the standard.
function functionMap(version) {
  const size = version * 4 + 17;
  const map = Array.from({ length: size }, () => new Array(size).fill(false));
  const mark = (row, col, height, width) => {
    for (let r = row; r < row + height; r++) {
      for (let c = col; c < col + width; c++) map[r][c] = true;
    }
  };
  mark(0, 0, 9, 9); // top-left finder, separator, format information
  mark(0, size - 8, 9, 8); // top-right finder, separator, format information
  mark(size - 8, 0, 8, 9); // bottom-left finder, separator, format information, dark module
  mark(6, 0, 1, size);
  mark(0, 6, size, 1);
  for (const r of ALIGNMENT[version]) {
    for (const c of ALIGNMENT[version]) {
      const onFinder = (r < 9 && c < 9) || (r < 9 && c > size - 10) || (r > size - 10 && c < 9);
      if (!onFinder) mark(r - 2, c - 2, 5, 5);
    }
  }
  if (version >= 7) {
    mark(0, size - 11, 6, 3);
    mark(size - 11, 0, 3, 6);
  }
  return map;
}

function countDataModules(version) {
  return functionMap(version).flat().filter((isFunction) => !isFunction).length;
}

// Format information positions, most significant bit first.
function formatPositions(size) {
  const first = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const second = [];
  for (let r = size - 1; r >= size - 7; r--) second.push([r, 8]);
  for (let c = size - 8; c < size; c++) second.push([8, c]);
  return [first, second];
}

function readAt(modules, positions) {
  return positions.reduce((value, [r, c]) => (value << 1) | (modules[r][c] ? 1 : 0), 0);
}

function readFormat(modules) {
  const [first, second] = formatPositions(modules.length);
  return [readAt(modules, first), readAt(modules, second)];
}

function decodeFormat(bits) {
  const unmasked = bits ^ 0b101010000010010;
  assert.equal(polyMod(unmasked, 0b10100110111), 0, 'format information is a BCH codeword');
  return { ecl: ['M', 'L', 'H', 'Q'][unmasked >>> 13], mask: (unmasked >>> 10) & 7 };
}

function encodeFormat(ecl, mask) {
  const data = ({ L: 1, M: 0, Q: 3, H: 2 }[ecl] << 3) | mask;
  return ((data << 10) | polyMod(data << 10, 0b10100110111)) ^ 0b101010000010010;
}

// Version information blocks, most significant bit first. In the
// bottom-left block bit k sits at row size-11+k%3, column floor(k/3); the
// top-right block is its mirror image across the diagonal.
function readVersion(modules) {
  const size = modules.length;
  let bottomLeft = 0;
  let topRight = 0;
  for (let k = 17; k >= 0; k--) {
    const near = size - 11 + (k % 3);
    const far = Math.floor(k / 3);
    bottomLeft = (bottomLeft << 1) | (modules[near][far] ? 1 : 0);
    topRight = (topRight << 1) | (modules[far][near] ? 1 : 0);
  }
  return [bottomLeft, topRight];
}

// Data bits in placement order, mask undone: two-module columns from the
// right, up first, then alternating, skipping the vertical timing column.
function readDataBits(modules, map, mask) {
  const size = modules.length;
  const bits = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let k = 0; k < size; k++) {
      const row = upward ? size - 1 - k : k;
      for (const col of [right, right - 1]) {
        if (!map[row][col]) bits.push(modules[row][col] !== MASK_CONDITIONS[mask](row, col));
      }
    }
    upward = !upward;
  }
  return bits;
}

function toBytes(bits) {
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | (bit ? 1 : 0), 0));
  }
  return bytes;
}

// Undoes the interleaving: data codewords round-robin (the long blocks are
// last), then EC codewords round-robin.
function deinterleave(codewords, version, ecl) {
  const blockCount = NUM_ECC_BLOCKS[ecl][version];
  const eccLength = ECC_CODEWORDS_PER_BLOCK[ecl][version];
  const dataTotal = DATA_CODEWORDS[version][LEVELS.indexOf(ecl)];
  const shortData = Math.floor(dataTotal / blockCount);
  const longBlocks = dataTotal % blockCount;
  const lengths = Array.from({ length: blockCount },
    (_, b) => shortData + (b >= blockCount - longBlocks ? 1 : 0));
  const blocks = lengths.map(() => []);
  let k = 0;
  for (let i = 0; i <= shortData; i++) {
    blocks.forEach((block, b) => { if (i < lengths[b]) block.push(codewords[k++]); });
  }
  for (let i = 0; i < eccLength; i++) blocks.forEach((block) => block.push(codewords[k++]));
  assert.equal(k, codewords.length, 'every codeword belongs to a block');
  return { blocks, lengths, eccLength };
}

// A Reed–Solomon codeword is a multiple of (x - α^0)…(x - α^(n-1)), so it
// evaluates to zero at each of those roots.
function assertReedSolomon(block, eccLength) {
  for (let i = 0, root = 1; i < eccLength; i++, root = gfMulSlow(root, 2)) {
    let value = 0;
    for (const byte of block) value = gfMulSlow(value, root) ^ byte;
    assert.equal(value, 0, `syndrome ${i} is zero`);
  }
}

// Reads the byte-mode segment, then checks the terminator and padding.
function parseSegment(data, version) {
  const bits = data.flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (byte >> i) & 1));
  let pos = 0;
  const read = (n) => {
    let value = 0;
    for (let i = 0; i < n; i++) value = (value << 1) | bits[pos++];
    return value;
  };
  assert.equal(read(4), 0b0100, 'byte mode indicator');
  const count = read(version < 10 ? 8 : 16);
  const bytes = Array.from({ length: count }, () => read(8));
  assert.ok(pos <= bits.length, 'the text fits in the data codewords');
  assert.equal(read(Math.min(4, bits.length - pos)), 0, 'terminator');
  while (pos % 8 !== 0) assert.equal(read(1), 0, 'zero bits up to a byte boundary');
  for (let n = 0; pos < bits.length; n++) assert.equal(read(8), n % 2 ? 0x11 : 0xEC, 'pad codeword');
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
}

function decode(modules) {
  const size = modules.length;
  const version = versionOf(size);
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 40, 'valid size');
  const [first, second] = readFormat(modules);
  assert.equal(first, second, 'both format copies agree');
  const { ecl, mask } = decodeFormat(first);
  const map = functionMap(version);
  const bits = readDataBits(modules, map, mask);
  assert.equal(bits.length, rawDataModules(version));
  const remainder = bits.slice(Math.floor(bits.length / 8) * 8);
  assert.ok(remainder.every((bit) => !bit), 'remainder bits are zero');
  const { blocks, lengths, eccLength } = deinterleave(toBytes(bits), version, ecl);
  blocks.forEach((block) => assertReedSolomon(block, eccLength));
  const data = blocks.flatMap((block, b) => block.slice(0, lengths[b]));
  return { text: parseSegment(data, version), version, ecl, mask };
}

// ---- independent mask penalty (rules 1–4 with N1=3, N2=3, N3=40, N4=10) ----

function scoreLines(lines) {
  let score = 0;
  for (const line of lines) {
    const text = line.map((dark) => (dark ? '1' : '0')).join('');
    for (const run of text.match(/0{5,}|1{5,}/g) || []) score += 3 + run.length - 5;
    const padded = `0000${text}0000`;
    score += 40 * (padded.match(/(?=00001011101)/g) || []).length;
    score += 40 * (padded.match(/(?=10111010000)/g) || []).length;
  }
  return score;
}

function penaltyOf(modules) {
  const size = modules.length;
  const columns = modules.map((_, c) => modules.map((row) => row[c]));
  let score = scoreLines(modules) + scoreLines(columns);
  for (let r = 0; r + 1 < size; r++) {
    for (let c = 0; c + 1 < size; c++) {
      const cells = [modules[r][c], modules[r][c + 1], modules[r + 1][c], modules[r + 1][c + 1]];
      if (cells.every((dark) => dark === cells[0])) score += 3;
    }
  }
  const dark = modules.flat().filter(Boolean).length;
  const total = size * size;
  return score + 10 * (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
}

// The same symbol under another mask, format information included.
function remask(modules, ecl, from, to) {
  const map = functionMap(versionOf(modules.length));
  const out = modules.map((row, r) => row.map((dark, c) => (map[r][c]
    ? dark : dark !== MASK_CONDITIONS[from](r, c) !== MASK_CONDITIONS[to](r, c))));
  const bits = encodeFormat(ecl, to);
  for (const positions of formatPositions(out.length)) {
    positions.forEach(([r, c], k) => { out[r][c] = ((bits >>> (14 - k)) & 1) === 1; });
  }
  return out;
}

function textOfLength(length, seed = 0) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_:/?&=.';
  return Array.from({ length }, (_, i) => chars[(i * 7 + seed * 13 + i * i) % chars.length]).join('');
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const PAIR_URL = 'localagent://pair?u=https://abcd-efgh-ijkl-mnop.trycloudflare.com'
  + '&c=AbCdEfGhIjKlMnOpQrStUv&k='
  + Array.from({ length: 87 }, (_, i) => BASE64URL[(i * 37 + 11) % 64]).join('');

// ---- tables ----

test('tables: data and EC codewords fill every version and level exactly', () => {
  for (let version = 1; version <= 40; version++) {
    const modules = countDataModules(version);
    assert.equal(rawDataModules(version), modules, `raw data modules of version ${version}`);
    assert.equal(modules % 8, remainderBits(version), `remainder bits of version ${version}`);
    const total = Math.floor(modules / 8);
    LEVELS.forEach((ecl, i) => {
      const blocks = NUM_ECC_BLOCKS[ecl][version];
      const ecc = ECC_CODEWORDS_PER_BLOCK[ecl][version];
      const label = `version ${version}-${ecl}`;
      assert.equal(DATA_CODEWORDS[version][i] + blocks * ecc, total, label);
      assert.equal(dataCodewords(version, ecl), DATA_CODEWORDS[version][i], label);
      assert.ok(Math.floor(DATA_CODEWORDS[version][i] / blocks) > 0, label);
    });
  }
});

test('tables: alignment pattern positions match annex E', () => {
  for (let version = 1; version <= 40; version++) {
    assert.deepEqual(alignmentPositions(version), ALIGNMENT[version], `version ${version}`);
  }
});

test('tables: byte-mode capacities at M and at version 40', () => {
  const atM = { 1: 14, 2: 26, 3: 42, 4: 62, 5: 84, 10: 213, 11: 251 };
  for (const [version, bytes] of Object.entries(atM)) assert.equal(byteCapacity(+version, 'M'), bytes);
  assert.deepEqual(LEVELS.map((ecl) => byteCapacity(40, ecl)), [2953, 2331, 1663, 1273]);
});

// ---- version choice and errors ----

test('qrMatrix: picks the smallest version that holds the bytes', () => {
  const cases = [[0, 1], [1, 1], [14, 1], [15, 2], [17, 2], [26, 2], [27, 3], [42, 3], [43, 4],
    [62, 4], [63, 5], [84, 5], [85, 6], [213, 10], [214, 11], [251, 11], [252, 12]];
  for (const [length, version] of cases) {
    const { size } = qrMatrix('x'.repeat(length), 'M');
    assert.equal(versionOf(size), version, `${length} bytes at M`);
  }
  assert.equal(versionOf(qrMatrix('x'.repeat(17), 'L').size), 1);
  assert.equal(versionOf(qrMatrix('x'.repeat(2331), 'M').size), 40);
});

test('qrMatrix: counts UTF-8 bytes, not characters', () => {
  assert.equal(versionOf(qrMatrix('я'.repeat(7), 'M').size), 1); // 14 bytes
  assert.equal(versionOf(qrMatrix('я'.repeat(8), 'M').size), 2); // 16 bytes
});

test('qrMatrix: rejects text that is too long, bad levels and non-strings', () => {
  assert.throws(() => qrMatrix('x'.repeat(2332), 'M'), /too long.*2332 bytes.*at most 2331 bytes/);
  assert.throws(() => qrMatrix('x'.repeat(1274), 'H'), /too long/);
  assert.throws(() => qrMatrix('hi', 'X'), /use L, M, Q or H/);
  assert.throws(() => qrMatrix(42), TypeError);
  assert.equal(qrMatrix('hi', 'q').size, 21);
});

// ---- function patterns ----

test('qrMatrix: finder patterns and separators at three corners', () => {
  for (const version of [1, 7, 40]) {
    const { size, modules } = qrMatrix(textOfLength(byteCapacity(version, 'L')), 'L');
    assert.equal(versionOf(size), version);
    for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
          assert.equal(modules[top + r][left + c], ring !== 2, `finder at ${top},${left}: ${r},${c}`);
        }
      }
    }
    for (let i = 0; i < 8; i++) {
      assert.equal(modules[7][i] || modules[i][7], false, 'top-left separator');
      assert.equal(modules[7][size - 1 - i] || modules[i][size - 8], false, 'top-right separator');
      assert.equal(modules[size - 8][i] || modules[size - 1 - i][7], false, 'bottom-left separator');
    }
  }
});

test('qrMatrix: timing patterns alternate and alignment patterns are drawn', () => {
  for (const version of [2, 7, 20, 40]) {
    const { size, modules } = qrMatrix(textOfLength(byteCapacity(version, 'Q')), 'Q');
    for (let i = 8; i < size - 8; i++) {
      assert.equal(modules[6][i], i % 2 === 0, `row 6, column ${i}`);
      assert.equal(modules[i][6], i % 2 === 0, `row ${i}, column 6`);
    }
    for (const r of ALIGNMENT[version]) {
      for (const c of ALIGNMENT[version]) {
        if ((r < 9 && c < 9) || (r < 9 && c > size - 10) || (r > size - 10 && c < 9)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const ring = Math.max(Math.abs(dr), Math.abs(dc));
            assert.equal(modules[r + dr][c + dc], ring !== 1, `alignment at ${r},${c}`);
          }
        }
      }
    }
  }
});

test('qrMatrix: dark module at row 4V+9, column 8', () => {
  for (const version of [1, 2, 9, 10, 25, 40]) {
    const { size, modules } = qrMatrix(textOfLength(byteCapacity(version, 'H')), 'H');
    assert.equal(versionOf(size), version);
    assert.equal(modules[4 * version + 9][8], true);
  }
});

// ---- format and version information ----

test('format information: both copies agree and decode to the level', () => {
  for (const ecl of LEVELS) {
    for (const text of ['', 'hello', textOfLength(100, 3)]) {
      const { modules } = qrMatrix(text, ecl);
      const [first, second] = readFormat(modules);
      assert.equal(first, second);
      assert.equal(decodeFormat(first).ecl, ecl);
      const { mask } = decodeFormat(first);
      assert.equal(first.toString(2).padStart(15, '0'), FORMAT_STRINGS[ecl][mask]);
    }
  }
});

test('format information: the annex C strings are valid BCH codewords', () => {
  for (const ecl of LEVELS) {
    FORMAT_STRINGS[ecl].forEach((string, mask) => {
      assert.deepEqual(decodeFormat(parseInt(string, 2)), { ecl, mask });
      assert.equal(encodeFormat(ecl, mask), parseInt(string, 2));
    });
  }
});

test('version information: both copies decode back to the version (7 and up)', () => {
  for (let version = 7; version <= 40; version++) {
    const { size, modules } = qrMatrix(textOfLength(byteCapacity(version, 'M'), version), 'M');
    assert.equal(versionOf(size), version);
    const [bottomLeft, topRight] = readVersion(modules);
    assert.equal(bottomLeft, topRight, `version ${version}: both copies agree`);
    assert.equal(polyMod(bottomLeft, 0b1111100100101), 0, `version ${version}: BCH codeword`);
    assert.equal(bottomLeft >>> 12, version);
    if (VERSION_STRINGS[version]) {
      assert.equal(bottomLeft.toString(2).padStart(18, '0'), VERSION_STRINGS[version]);
    }
  }
});

// ---- read back ----

test('decoder: reads back the text for many versions and levels', () => {
  for (const version of [1, 2, 5, 7, 11, 14, 20, 27, 40]) {
    for (const ecl of LEVELS) {
      const capacity = byteCapacity(version, ecl);
      for (const length of [capacity, Math.max(0, capacity - 3)]) {
        const text = textOfLength(length, version);
        const { modules } = qrMatrix(text, ecl);
        const decoded = decode(modules);
        if (length === capacity) assert.equal(decoded.version, version, `${version}-${ecl}`);
        assert.equal(decoded.ecl, ecl);
        assert.equal(decoded.text, text, `${version}-${ecl}, ${length} bytes`);
      }
    }
  }
});

test('decoder: reads back empty, short and non-ASCII text', () => {
  const texts = ['', 'A', 'hello', 'Привет, мир!', '日本語のテキスト', 'four-byte \u{1F680} characters', PAIR_URL];
  for (const text of texts) {
    for (const ecl of LEVELS) assert.equal(decode(qrMatrix(text, ecl).modules).text, text);
  }
});

test('mask: the chosen mask has the lowest penalty of the eight, the first on a tie', () => {
  const cases = [['hello', 'M'], [textOfLength(60), 'L'], [textOfLength(200, 2), 'Q'],
    [PAIR_URL, 'M'], [textOfLength(3, 1), 'L'], [textOfLength(5, 4), 'H']];
  // Every length up to 40 at every level: rule 4 decides one of these
  // (18 bytes at Q) and a tie between two masks decides another.
  for (let length = 0; length <= 40; length++) {
    for (const ecl of LEVELS) cases.push([textOfLength(length, 2), ecl]);
  }
  let ties = 0;
  for (const [text, ecl] of cases) {
    const { modules } = qrMatrix(text, ecl);
    const { mask } = decodeFormat(readFormat(modules)[0]);
    const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((other) => penaltyOf(remask(modules, ecl, mask, other)));
    const lowest = Math.min(...scores);
    assert.equal(scores[mask], penaltyOf(modules));
    assert.equal(mask, scores.indexOf(lowest), `${text.length} bytes at ${ecl}: ${scores.join(', ')}`);
    if (scores.filter((score) => score === lowest).length > 1) ties++;
  }
  assert.ok(ties > 0, 'at least one case has two masks tied for the lowest penalty');
});

// ---- the pairing link and the SVG ----

test('pairing link: encodes and reads back at M', () => {
  assert.equal(PAIR_URL.length, 180);
  const { size, modules } = qrMatrix(PAIR_URL, 'M');
  // 180 bytes is exactly the byte capacity of version 9 at M.
  assert.equal(versionOf(size), 9);
  assert.equal(decode(modules).text, PAIR_URL);
  const longer = `${PAIR_URL}&n=${'x'.repeat(47)}`;
  assert.equal(longer.length, 230);
  assert.equal(versionOf(qrMatrix(longer, 'M').size), 11);
  assert.equal(decode(qrMatrix(longer, 'M').modules).text, longer);
});

test('qrSvg: one path of unit squares on a white background', () => {
  const border = 4;
  const { size, modules } = qrMatrix(PAIR_URL, 'M');
  const svg = qrSvg(PAIR_URL);
  const full = size + border * 2;
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" '));
  assert.ok(svg.endsWith('</svg>'));
  assert.match(svg, new RegExp(`viewBox="0 0 ${full} ${full}"`));
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.doesNotMatch(svg.match(/^<svg[^>]*>/)[0], /\b(width|height)=/);
  assert.match(svg, new RegExp(`<rect width="${full}" height="${full}" fill="#fff"/>`));
  assert.equal(svg.match(/<path /g).length, 1);
  assert.match(svg, /<path d="[^"]+" fill="#000"\/><\/svg>$/);
  const drawn = Array.from({ length: size }, () => new Array(size).fill(false));
  const d = svg.match(/ d="([^"]+)"/)[1];
  const squares = [...d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)];
  assert.equal(squares.map((m) => m[0]).join(''), d, 'the path is only unit squares');
  for (const [, x, y] of squares) drawn[+y - border][+x - border] = true;
  assert.deepEqual(drawn, modules);
});

test('qrSvg: border option and validation', () => {
  const svg = qrSvg('hi', { ecc: 'H', border: 0 });
  assert.match(svg, /viewBox="0 0 21 21"/);
  assert.match(svg, /d="M0 0h1v1h-1z/);
  assert.match(qrSvg('hi', { border: 2 }), /viewBox="0 0 25 25"/);
  assert.throws(() => qrSvg('hi', { border: -1 }), /border/);
  assert.throws(() => qrSvg('hi', { border: 1.5 }), /border/);
});
