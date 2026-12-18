// qr-tables.js — the QR code tables from ISO/IEC 18004.
//
// For every version (1–40) and error correction level: how many error
// correction codewords each block has and how many blocks the codewords are
// split into (ISO/IEC 18004 table 9, the same values as Project Nayuki's QR
// Code generator). Also how many modules each version has for data and
// error correction, where its alignment patterns sit (annex E), the eight
// data masks (table 10) and the GF(256) log tables Reed–Solomon uses.
// The tests check the block tables against the data capacity table.

// Index 0 is unused, so a version number is its own index.
export const ECC_CODEWORDS_PER_BLOCK = {
  L: [0,
    7, 10, 15, 20, 26, 18, 20, 24, 30, 18, // 1–10
    20, 24, 26, 30, 22, 24, 28, 30, 28, 28, // 11–20
    28, 28, 30, 30, 26, 28, 30, 30, 30, 30, // 21–30
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30], // 31–40
  M: [0,
    10, 16, 26, 18, 24, 16, 18, 22, 22, 26,
    30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
    26, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [0,
    13, 22, 18, 26, 18, 24, 18, 22, 20, 24,
    28, 26, 24, 20, 30, 24, 28, 28, 26, 30,
    28, 30, 30, 30, 30, 28, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [0,
    17, 28, 22, 16, 22, 28, 26, 26, 24, 28,
    24, 28, 22, 24, 24, 30, 28, 28, 26, 28,
    30, 24, 30, 30, 30, 30, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};

export const NUM_ECC_BLOCKS = {
  L: [0,
    1, 1, 1, 1, 1, 2, 2, 2, 2, 4, // 1–10
    4, 4, 4, 4, 6, 6, 6, 6, 7, 8, // 11–20
    8, 9, 9, 10, 12, 12, 12, 13, 14, 15, // 21–30
    16, 17, 18, 19, 19, 20, 21, 22, 24, 25], // 31–40
  M: [0,
    1, 1, 1, 2, 2, 4, 4, 4, 5, 5,
    5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
    17, 17, 18, 20, 21, 23, 25, 26, 28, 29,
    31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [0,
    1, 1, 2, 2, 4, 4, 6, 6, 8, 8,
    8, 10, 12, 16, 12, 17, 16, 18, 21, 20,
    23, 23, 25, 27, 29, 34, 34, 35, 38, 40,
    43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [0,
    1, 1, 2, 4, 4, 4, 5, 6, 8, 8,
    11, 11, 16, 16, 18, 16, 19, 21, 25, 25,
    25, 34, 30, 32, 35, 37, 40, 42, 45, 48,
    51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

// Modules left for data and error correction (remainder bits included):
// the whole symbol minus the finder patterns with their separators, the
// timing patterns, format information, the dark module, the alignment
// patterns and, from version 7, the version information.
export function rawDataModules(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    modules -= (25 * count - 10) * count - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}

// Data codewords a version holds at a level, once error correction is taken out.
export function dataCodewords(version, ecl) {
  const total = Math.floor(rawDataModules(version) / 8);
  return total - ECC_CODEWORDS_PER_BLOCK[ecl][version] * NUM_ECC_BLOCKS[ecl][version];
}

// Row and column coordinates of the alignment pattern centres, ascending.
// They are evenly spaced from the far edge back towards 6 (version 32 is the
// one version whose spacing the rounding below has to special-case).
export function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = version * 4 + 10; positions.length < count; pos -= step) {
    positions.splice(1, 0, pos);
  }
  return positions;
}

// Data mask conditions by mask number: a data module at (row, col) is
// flipped where its condition holds.
export const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

// Powers of α and their logarithms in GF(256) with the field polynomial
// x^8 + x^4 + x^3 + x^2 + 1 (0x11D). GF_EXP is doubled in length so a sum
// of two logarithms indexes it directly.
export const GF_EXP = new Uint8Array(512);
export const GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x;
  GF_LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11D;
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
