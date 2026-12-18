// case-fold.js — letter case the way NTFS compares file names (moved out of
// paths.js unchanged; paths.js re-exports winLower).

// Windows folds case with its own tables, which differ from JavaScript's
// toLowerCase in three directions.
//
// JavaScript folds letters Windows leaves alone — the Kelvin sign (U+212A),
// the Ohm sign (U+2126), the Angstrom sign (U+212B) and the capital sharp s
// (U+1E9E) — so "...\worK" and "...\maẞe" would count as inside "...\work"
// and "...\maße". JavaScript also expands full case mappings Windows does
// not: "ß" becomes "SS" and "ﬁ" becomes "FI". And JavaScript links some
// letters NTFS keeps apart even though both mappings are single characters:
// NTFS's case table simply has no entry for them, so U+019B and U+A7DC,
// U+023F and U+2C7E, the Cherokee pairs and the rest stay two names on the
// disk.
//
// Windows compares file names with simple uppercase mappings, so fold the
// same way: a character whose uppercase is a single character folds to it,
// and a character whose uppercase is more than one character (a full
// mapping, like ß to SS) stays as it is — except the Greek letters with a
// written iota, whose single-character lowercase uppercases back to the full
// form, which Windows folds to the lowercase. The characters NTFS keeps
// apart are listed below and never fold. The result is the form Windows
// would compare: "WORK" and "work" fold to the same text, while Å and å,
// ẞ and ß, K and k, Ω and ω, and every pair in the list fold apart.

// Code points NTFS does not case-fold with their partner, measured against
// the disk: for every pair of single letters JavaScript case-maps together,
// the disk was asked whether the two names are the same folder. These are
// the characters whose partner the disk keeps apart, so folding them would
// let "r\u019bq" count as inside "r\ua7dcq". Both letters of each apart
// pair are listed, so neither side folds.
const NTFS_APART_RANGES = [
  '019B', '023F-0240', '0252', '025C', '0261', '0264-0266', '026A', '026C',
  '0282', '0287', '029D-029E', '037F', '03F3', '0524-052F', '10C7', '10CD',
  '10D0-10FA', '10FD-10FF', '13A0-13F5', '13F8-13FD', '1C89-1C8A',
  '1C90-1CBA', '1CBD-1CBF', '1D8E', '2C2F', '2C5F', '2C70', '2C7E-2C7F',
  '2CEB-2CEE', '2CF2-2CF3', '2D27', '2D2D', 'A660-A661', 'A698-A69B',
  'A78D', 'A790-A794', 'A796-A7AE', 'A7B0-A7DC', 'A7F5-A7F6', 'AB53',
  'AB70-ABBF',
];
const NTFS_APART = new Set();
for (const range of NTFS_APART_RANGES) {
  const [from, to] = range.split('-');
  const start = parseInt(from, 16);
  const end = to === undefined ? start : parseInt(to, 16);
  for (let cp = start; cp <= end; cp++) NTFS_APART.add(cp);
}

export function winLower(value) {
  let out = '';
  for (const ch of String(value)) {
    const cp = ch.codePointAt(0);
    // A letter NTFS keeps apart from its partner never folds.
    if (NTFS_APART.has(cp)) {
      out += ch;
      continue;
    }
    const up = ch.toUpperCase();
    const down = ch.toLowerCase();
    // Fold only when Windows folds. A single-character uppercase is not
    // enough: JavaScript also folds letters NTFS keeps apart — the long s
    // (ſ), the dotless i (ı), the micro sign (µ), the Kelvin sign (K) —
    // because their uppercase is a single character. The pair has to be a
    // simple inverse: the uppercase lowercases back to the character and
    // the character's lowercase uppercases back to the uppercase. Then "a"
    // and "α" fold while "ſ", "ı", "µ" and "K" stay, and "ß" stays because
    // its uppercase is the two characters "SS".
    if (up.length === 1 && down.length === 1
      && up.toLowerCase() === ch && down.toUpperCase() === up) {
      out += up;
    } else if (up.length > 1 && down.length === 1 && down.toUpperCase() === up) {
      // A full (multi-character) uppercase but a single-character lowercase
      // that uppercases back to it: the Greek letters with a written iota,
      // such as ᾳ and ᾼ. Windows folds them to the lowercase form, which
      // JavaScript's toUpperCase would expand to two characters.
      out += down;
    } else {
      out += ch;
    }
  }
  return out;
}
