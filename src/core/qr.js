// qr.js — QR code encoder with no dependencies.
//
// qrMatrix(text, ecc) encodes text as UTF-8 in byte mode, in the smallest
// version (1–40) that holds it at the chosen error correction level, and
// returns the modules (true = dark) under the mask with the lowest penalty.
// qrSvg(text, options) draws the same symbol as one SVG path.
// It follows ISO/IEC 18004: data encoding, Reed–Solomon error correction,
// block interleaving, function patterns, format and version information,
// masking and mask selection. The tables live in qr-tables.js.

import {
  ECC_CODEWORDS_PER_BLOCK, NUM_ECC_BLOCKS, MASKS, GF_EXP, GF_LOG,
  alignmentPositions, dataCodewords, rawDataModules,
} from './qr-tables.js';

const LEVELS = ['L', 'M', 'Q', 'H'];
// The two bits each error correction level has in the format information.
const LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };
// Weights of the four mask penalty rules.
const [N1, N2, N3, N4] = [3, 3, 40, 10];

function charCountBits(version) {
  return version <= 9 ? 8 : 16;
}

function byteCapacity(version, ecl) {
  return Math.floor((dataCodewords(version, ecl) * 8 - 4 - charCountBits(version)) / 8);
}

function pickVersion(length, ecl) {
  for (let version = 1; version <= 40; version++) {
    if (length <= byteCapacity(version, ecl)) return version;
  }
  throw new Error(`The text is too long for a QR code: it takes ${length} bytes, `
    + `and at error correction level ${ecl} a QR code holds at most ${byteCapacity(40, ecl)} bytes.`);
}

function appendBits(bits, value, count) {
  for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

// Mode indicator, character count, the bytes, the terminator, zero bits up
// to a byte boundary, then pad codewords up to the version's data capacity.
function encodeData(bytes, version, ecl) {
  const capacityBits = dataCodewords(version, ecl) * 8;
  const bits = [];
  appendBits(bits, 0b0100, 4);
  appendBits(bits, bytes.length, charCountBits(version));
  for (const byte of bytes) appendBits(bits, byte, 8);
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  for (let pad = 0xEC; codewords.length < capacityBits / 8; pad ^= 0xEC ^ 0x11) {
    codewords.push(pad);
  }
  return codewords;
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

// (x - α^0)(x - α^1)…(x - α^(degree-1)), highest power first.
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = [...poly, 0];
    for (let j = 0; j < poly.length; j++) next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    poly = next;
  }
  return poly;
}

// Remainder of data(x)·x^degree divided by the generator: the EC codewords.
function rsRemainder(data, generator) {
  const rem = new Array(generator.length - 1).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < rem.length; i++) rem[i] ^= gfMul(generator[i + 1], factor);
  }
  return rem;
}

// Splits the data into blocks (the short ones first, the long ones one data
// codeword longer), adds error correction to each and interleaves them.
function addErrorCorrection(data, version, ecl) {
  const blockCount = NUM_ECC_BLOCKS[ecl][version];
  const eccLength = ECC_CODEWORDS_PER_BLOCK[ecl][version];
  const total = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blockCount - (total % blockCount);
  const shortData = Math.floor(total / blockCount) - eccLength;
  const generator = rsGenerator(eccLength);
  const blocks = [];
  for (let i = 0, start = 0; i < blockCount; i++) {
    const length = shortData + (i < shortBlocks ? 0 : 1);
    const part = data.slice(start, start + length);
    start += length;
    blocks.push({ data: part, ecc: rsRemainder(part, generator) });
  }
  const out = [];
  for (let i = 0; i <= shortData; i++) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i]);
  }
  for (let i = 0; i < eccLength; i++) {
    for (const block of blocks) out.push(block.ecc[i]);
  }
  return out;
}

function createGrid(version) {
  const size = version * 4 + 17;
  const blank = () => Array.from({ length: size }, () => new Array(size).fill(false));
  return { version, size, modules: blank(), reserved: blank() };
}

function setFunction(grid, row, col, dark) {
  grid.modules[row][col] = dark;
  grid.reserved[row][col] = true;
}

function bitAt(value, i) {
  return ((value >>> i) & 1) === 1;
}

// Square rings around (row, col) out to `radius`, clipped to the symbol;
// isDark(ring) gives each ring's colour (ring 0 is the centre module).
function drawRings(grid, row, col, radius, isDark) {
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dc = -radius; dc <= radius; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= grid.size || c < 0 || c >= grid.size) continue;
      setFunction(grid, r, c, isDark(Math.max(Math.abs(dr), Math.abs(dc))));
    }
  }
}

function formatBits(ecl, mask) {
  const data = (LEVEL_BITS[ecl] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
  return (version << 12) | rem;
}

// Bit 0 is the least significant bit of the 15-bit format information.
function drawFormat(grid, ecl, mask) {
  const bits = formatBits(ecl, mask);
  const { size } = grid;
  // First copy, around the top-left finder.
  for (let i = 0; i <= 5; i++) setFunction(grid, i, 8, bitAt(bits, i));
  setFunction(grid, 7, 8, bitAt(bits, 6));
  setFunction(grid, 8, 8, bitAt(bits, 7));
  setFunction(grid, 8, 7, bitAt(bits, 8));
  for (let i = 9; i < 15; i++) setFunction(grid, 8, 14 - i, bitAt(bits, i));
  // Second copy, split between the top-right and bottom-left finders.
  for (let i = 0; i < 8; i++) setFunction(grid, 8, size - 1 - i, bitAt(bits, i));
  for (let i = 8; i < 15; i++) setFunction(grid, size - 15 + i, 8, bitAt(bits, i));
  setFunction(grid, size - 8, 8, true); // the dark module
}

// Two 6×3 copies: above the bottom-left finder and left of the top-right one.
function drawVersion(grid) {
  if (grid.version < 7) return;
  const bits = versionBits(grid.version);
  for (let i = 0; i < 18; i++) {
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunction(grid, b, a, bitAt(bits, i));
    setFunction(grid, a, b, bitAt(bits, i));
  }
}

function drawFunctionPatterns(grid) {
  const { size, version } = grid;
  for (let i = 0; i < size; i++) {
    setFunction(grid, 6, i, i % 2 === 0);
    setFunction(grid, i, 6, i % 2 === 0);
  }
  // Finder patterns with their light separators (rings 2 and 4 are light).
  for (const [row, col] of [[3, 3], [3, size - 4], [size - 4, 3]]) {
    drawRings(grid, row, col, 4, (ring) => ring !== 2 && ring !== 4);
  }
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  positions.forEach((row, i) => positions.forEach((col, j) => {
    const onFinder = (i === 0 && (j === 0 || j === last)) || (i === last && j === 0);
    if (!onFinder) drawRings(grid, row, col, 2, (ring) => ring !== 1);
  }));
  drawFormat(grid, 'M', 0); // reserves the area; redrawn once the mask is known
  drawVersion(grid);
}

// Two-module-wide columns from the right edge, zigzagging up then down,
// skipping function modules and the vertical timing column.
function drawCodewords(grid, codewords) {
  const { size, modules, reserved } = grid;
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (reserved[row][col] || bit >= codewords.length * 8) continue;
        modules[row][col] = bitAt(codewords[bit >>> 3], 7 - (bit & 7));
        bit++;
      }
    }
  }
}

// Flips the data modules the mask selects; applying it twice undoes it.
function applyMask(grid, mask) {
  const flip = MASKS[mask];
  for (let r = 0; r < grid.size; r++) {
    for (let c = 0; c < grid.size; c++) {
      if (!grid.reserved[r][c] && flip(r, c)) grid.modules[r][c] = !grid.modules[r][c];
    }
  }
}

// Rule 1: N1 + (length - 5) for each run of five or more same-colour modules.
function runPenalty(line) {
  let score = 0;
  let start = 0;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[start]) continue;
    if (i - start >= 5) score += N1 + (i - start - 5);
    start = i;
  }
  return score;
}

// Rule 3: dark-light-dark×3-light-dark with four light modules on one side.
// Outside the symbol counts as light, as the quiet zone is.
const FINDER_LIKE = [true, false, true, true, true, false, true];
const LIGHT_4 = [false, false, false, false];

function finderPenalty(line) {
  const padded = [...LIGHT_4, ...line, ...LIGHT_4];
  const lightAt = (start) => padded.slice(start, start + 4).every((dark) => !dark);
  let count = 0;
  for (let i = 4; i <= line.length - 3; i++) {
    if (!FINDER_LIKE.every((dark, k) => padded[i + k] === dark)) continue;
    if (lightAt(i - 4)) count++;
    if (lightAt(i + 7)) count++;
  }
  return count * N3;
}

// Rule 2: N2 for each 2×2 block of one colour.
function blockPenalty(modules) {
  let score = 0;
  for (let r = 0; r < modules.length - 1; r++) {
    for (let c = 0; c < modules.length - 1; c++) {
      const dark = modules[r][c];
      const same = modules[r][c + 1] === dark && modules[r + 1][c] === dark;
      if (same && modules[r + 1][c + 1] === dark) score += N2;
    }
  }
  return score;
}

// Rule 4: N4 for each full 5% the share of dark modules is away from 50%.
function balancePenalty(modules) {
  const total = modules.length * modules.length;
  const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  return (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * N4;
}

function penalty(modules) {
  const columns = modules.map((_, c) => modules.map((row) => row[c]));
  let score = blockPenalty(modules) + balancePenalty(modules);
  for (const line of [...modules, ...columns]) score += runPenalty(line) + finderPenalty(line);
  return score;
}

// Tries all eight masks (format information included) and keeps the one
// with the lowest penalty; the first one wins a tie.
function chooseMask(grid, ecl) {
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(grid, mask);
    drawFormat(grid, ecl, mask);
    const score = penalty(grid.modules);
    if (score < bestScore) [best, bestScore] = [mask, score];
    applyMask(grid, mask);
  }
  applyMask(grid, best);
  drawFormat(grid, ecl, best);
}

export function qrMatrix(text, ecc = 'M') {
  if (typeof text !== 'string') throw new TypeError('The QR code text must be a string.');
  const ecl = String(ecc).toUpperCase();
  if (!LEVELS.includes(ecl)) {
    throw new Error(`Unknown QR error correction level "${ecc}": use L, M, Q or H.`);
  }
  const bytes = new TextEncoder().encode(text);
  const version = pickVersion(bytes.length, ecl);
  const grid = createGrid(version);
  drawFunctionPatterns(grid);
  drawCodewords(grid, addErrorCorrection(encodeData(bytes, version, ecl), version, ecl));
  chooseMask(grid, ecl);
  return { size: grid.size, modules: grid.modules };
}

export function qrSvg(text, { ecc = 'M', border = 4 } = {}) {
  if (!Number.isInteger(border) || border < 0) {
    throw new Error('The QR code border must be a whole number of modules, 0 or more.');
  }
  const { size, modules } = qrMatrix(text, ecc);
  const full = size + border * 2;
  let path = '';
  modules.forEach((row, r) => row.forEach((dark, c) => {
    if (dark) path += `M${c + border} ${r + border}h1v1h-1z`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges">`
    + `<rect width="${full}" height="${full}" fill="#fff"/>`
    + `<path d="${path}" fill="#000"/></svg>`;
}
