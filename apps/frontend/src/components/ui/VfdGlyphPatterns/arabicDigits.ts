/**
 * Pixel patterns for the digits of the Arabic script: the Persian digits
 * (U+06F0 to U+06F9) and the Arabic-Indic digits (U+0660 to U+0669).
 *
 * Both sets are drawn at the full cell height of the Latin digits. They share
 * the shapes of 0, 1, 2, 3, 7, 8 and 9 and differ at 4, 5 and 6. The order a
 * number is drawn in inside right-to-left text comes from `vfdRtlText.ts`.
 * Each value is a row-major 5x7 bitmask using "1" for lit and "0" for unlit
 * pixels.
 */

/** Number of digits in each set, from zero to nine. */
const DIGIT_COUNT = 10;

/** Code point of the Persian zero `۰`; the other Persian digits follow it in order. */
const PERSIAN_ZERO = 0x06f0;

/** Code point of the Arabic-Indic zero `٠`; the other Arabic-Indic digits follow it in order. */
const ARABIC_INDIC_ZERO = 0x0660;

/** Patterns keyed by the value of the digit they draw, from 0 to 9. */
type DigitPatterns = Readonly<Partial<Record<number, readonly string[]>>>;

/** The patterns the Persian and the Arabic-Indic digit of the same value share. */
const SHARED_DIGIT_PATTERNS: DigitPatterns = {
  0: ["00000", "00000", "00100", "01110", "00100", "00000", "00000"],
  1: ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
  2: ["10001", "11110", "01000", "01000", "01000", "01000", "01000"],
  3: ["10101", "11110", "01000", "01000", "01000", "01000", "01000"],
  7: ["10001", "10001", "01010", "01010", "01010", "00100", "00100"],
  8: ["00100", "00100", "01010", "01010", "01010", "10001", "10001"],
  9: ["01110", "10001", "10001", "01111", "00001", "00001", "00001"],
};

/** The Persian 4, 5 and 6, which differ from their Arabic-Indic counterparts. */
const PERSIAN_ONLY_PATTERNS: DigitPatterns = {
  4: ["01011", "01100", "01011", "01100", "01000", "01000", "01000"],
  5: ["00000", "00100", "01010", "10001", "10001", "10101", "01010"],
  6: ["00110", "01000", "01001", "00110", "00100", "01000", "10000"],
};

/** The Arabic-Indic 4, 5 and 6, which differ from their Persian counterparts. */
const ARABIC_INDIC_ONLY_PATTERNS: DigitPatterns = {
  4: ["00110", "01000", "00110", "01000", "10000", "10000", "01111"],
  5: ["00000", "00000", "01110", "10001", "10001", "10001", "01110"],
  6: ["11110", "10010", "00010", "00010", "00010", "00010", "00010"],
};

/**
 * Builds the glyph table of one digit set.
 *
 * @param zero Code point of the set's zero; digit `n` sits at `zero + n`.
 * @param ownPatterns The patterns of the digits whose shape is particular to
 *   this set. Every other digit takes its pattern from
 *   {@link SHARED_DIGIT_PATTERNS}.
 * @returns The ten digits of the set, keyed by their character.
 */
function digitGlyphs(zero: number, ownPatterns: DigitPatterns): Record<string, readonly string[]> {
  return Object.fromEntries(
    Array.from({ length: DIGIT_COUNT }, (_, value) => [
      String.fromCodePoint(zero + value),
      ownPatterns[value] ?? SHARED_DIGIT_PATTERNS[value] ?? [],
    ]),
  );
}

/** Every Persian and Arabic-Indic digit, keyed by its character. */
export const ARABIC_DIGIT_GLYPHS: Record<string, readonly string[]> = {
  ...digitGlyphs(PERSIAN_ZERO, PERSIAN_ONLY_PATTERNS),
  ...digitGlyphs(ARABIC_INDIC_ZERO, ARABIC_INDIC_ONLY_PATTERNS),
};
