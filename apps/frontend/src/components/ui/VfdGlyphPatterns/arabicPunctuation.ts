/**
 * Pixel patterns for the punctuation marks of the Arabic script.
 *
 * The comma and the semicolon use the turned comma of the Arabic script, and
 * the question mark is the mirrored Latin `?`. These marks have no direction
 * of their own, so `vfdRtlText.ts` draws them as they are and never mirrors
 * them again. The decimal and the thousands separator stay inside a number,
 * as `NUMBER_SEPARATOR` in `vfdRtlText.ts` defines. Each value is a row-major
 * 5x7 bitmask using "1" for lit and "0" for unlit pixels.
 */
export const ARABIC_PUNCTUATION_GLYPHS: Record<string, readonly string[]> = {
  /** U+060C ARABIC COMMA. */
  "،": ["00000", "00000", "00000", "00010", "00100", "00110", "00000"],
  /** U+061B ARABIC SEMICOLON. */
  "؛": ["00000", "00010", "00100", "00110", "00000", "00110", "00110"],
  /** U+061F ARABIC QUESTION MARK. */
  "؟": ["01110", "10001", "10000", "01000", "00100", "00000", "00100"],
  /** U+066B ARABIC DECIMAL SEPARATOR. */
  "٫": ["00000", "00000", "00000", "00000", "00010", "00010", "00100"],
  /** U+066C ARABIC THOUSANDS SEPARATOR. */
  "٬": ["00000", "00000", "00000", "00000", "00000", "00010", "00100"],
};
