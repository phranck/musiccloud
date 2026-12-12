/**
 * Pixel patterns for the Arabic script as written in Persian and Arabic.
 *
 * An Arabic letter changes its shape with its place in a word, so each letter
 * has four patterns, one per joined form. A form is drawn into the matrix
 * through its own code point in the Unicode private-use area, starting at
 * {@link ARABIC_SHAPED_BASE}, which `vfdRtlText.ts` picks when it shapes a
 * string. The control glyphs in `control.ts` use the private-use range from
 * `U+E000`, so the two ranges do not meet.
 *
 * Every joining stroke runs along {@link ARABIC_BASELINE_ROW}. A form that
 * joins the letter before it lights that row in its rightmost column, and a
 * form that joins the letter after it lights the row in its leftmost column,
 * so the canvas only has to light the gap dot between them
 * ({@link arabicJoinGapMask}) for the stroke to read as one line.
 *
 * Each value is a row-major 5x7 bitmask using "1" for lit and "0" for unlit
 * pixels, like the other glyph subsets.
 */

/** A row-major 5x7 glyph pattern. */
type Pattern = readonly string[];

/** An unlit pattern row. */
const E = "00000";

/**
 * The pattern row every joining stroke runs along: the fifth of seven rows,
 * which leaves the two rows below it for the dots and tails under the line.
 */
export const ARABIC_BASELINE_ROW = 4;

/** First private-use code point of the shaped forms, `U+F100`. */
export const ARABIC_SHAPED_BASE = 0xf100;

/**
 * The four joined forms of a letter, in the order their code points follow
 * each other from a letter's first code point.
 *
 * - `Isolated`: joins neither neighbour.
 * - `Final`: joins the letter before it, which stands to its right.
 * - `Initial`: joins the letter after it, which stands to its left.
 * - `Medial`: joins both.
 */
export const ArabicForm = { Isolated: 0, Final: 1, Initial: 2, Medial: 3 } as const;
export type ArabicForm = (typeof ArabicForm)[keyof typeof ArabicForm];

/** How many forms each letter allocates code points for. */
const FORM_COUNT = 4;

/**
 * How a letter joins its neighbours, after the joining types of the Unicode
 * standard.
 *
 * - `Dual`: joins the letter before it and the letter after it.
 * - `Right`: joins only the letter before it, such as `ا`, `د`, `ر` and `و`,
 *   so the letter after it always starts a new group.
 * - `None`: joins neither, such as the standalone hamza `ء`.
 */
export const ArabicJoining = { Dual: "dual", Right: "right", None: "none" } as const;
export type ArabicJoining = (typeof ArabicJoining)[keyof typeof ArabicJoining];

/** One letter: how it joins and its four forms, indexed by {@link ArabicForm}. */
interface ArabicLetter {
  /** How the letter joins its neighbours. */
  joining: ArabicJoining;
  /** The isolated, final, initial and medial pattern, in that order. */
  forms: readonly [Pattern, Pattern, Pattern, Pattern];
}

/**
 * Lights the pixels of `marks` on top of `body`, so letters that share a body
 * and differ only in their dots are drawn from one shape.
 *
 * @param body The shared letter shape.
 * @param marks Pattern rows to add, keyed by row index; rows not named stay as they are.
 * @returns A new pattern with both sets of pixels lit.
 */
function withMarks(body: Pattern, marks: Readonly<Record<number, string>>): Pattern {
  return body.map((row, index) => {
    const mark = marks[index];
    if (!mark) return row;
    return Array.from(row, (pixel, column) => (pixel === "1" || mark[column] === "1" ? "1" : "0")).join("");
  });
}

/**
 * Builds a letter that joins both neighbours.
 *
 * @returns The letter with its four forms in {@link ArabicForm} order.
 */
function dualJoining(isolated: Pattern, final: Pattern, initial: Pattern, medial: Pattern): ArabicLetter {
  return { joining: ArabicJoining.Dual, forms: [isolated, final, initial, medial] };
}

/**
 * Builds a letter that joins only the letter before it. Its initial and medial
 * slots repeat the isolated and final shape, because the shaper never picks them.
 *
 * @returns The letter with its four forms in {@link ArabicForm} order.
 */
function rightJoining(isolated: Pattern, final: Pattern): ArabicLetter {
  return { joining: ArabicJoining.Right, forms: [isolated, final, isolated, final] };
}

/**
 * Builds a letter with one shape in every position.
 *
 * @returns The letter with the same pattern in all four slots.
 */
function sameInEveryForm(joining: ArabicJoining, pattern: Pattern): ArabicLetter {
  return { joining, forms: [pattern, pattern, pattern, pattern] };
}

/** The short tooth of `ب`, `ت`, `ن` and `ی` at the start of a group. */
const TOOTH_INITIAL: Pattern = [E, E, E, "00010", "11110", E, E];
/** The short tooth inside a group. */
const TOOTH_MEDIAL: Pattern = [E, E, E, "00100", "11111", E, E];
/** The open bowl of `ب`, `ت` and `پ` at the end of a group. */
const BOWL: Pattern = [E, E, E, "10001", "11111", E, E];
const ALEF_ISOLATED: Pattern = ["00100", "00100", "00100", "00100", "00100", E, E];
const ALEF_FINAL: Pattern = ["00100", "00100", "00100", "00100", "00111", E, E];
/** A shorter alef that leaves the top rows free for a hamza or a madda. */
const SHORT_ALEF_ISOLATED: Pattern = [E, E, "00100", "00100", "00100", E, E];
const SHORT_ALEF_FINAL: Pattern = [E, E, "00100", "00100", "00111", E, E];
const DAL_ISOLATED: Pattern = [E, E, "01100", "00010", "11110", E, E];
const DAL_FINAL: Pattern = [E, E, "01100", "00010", "11111", E, E];
const REH_ISOLATED: Pattern = [E, E, E, "00010", "00010", "00100", "11000"];
const REH_FINAL: Pattern = [E, E, E, E, "00011", "00100", "11000"];
const SEEN: Pattern = [E, E, E, "10101", "11111", E, E];
const SAD: Pattern = [E, E, "00111", "10101", "11111", E, E];
const TAH: Pattern = ["01000", "01000", "01110", "01010", "11111", E, E];
const AIN_ISOLATED: Pattern = [E, "00110", "01000", "00110", "01000", "10000", "01111"];
const AIN_FINAL: Pattern = [E, E, "01110", "00100", "01111", "10000", "01111"];
const AIN_INITIAL: Pattern = [E, E, "00110", "01000", "11110", E, E];
const AIN_MEDIAL: Pattern = [E, E, "01110", "00100", "11111", E, E];
const FEH: Pattern = [E, E, "00111", "00101", "11111", E, E];
const QAF_ISOLATED: Pattern = [E, E, "00111", "00101", "10111", "10001", "01110"];
const KAF_ISOLATED: Pattern = ["00010", "00100", "00010", "10001", "11111", E, E];
const KAF_INITIAL: Pattern = ["00010", "00100", "00010", "00001", "11111", E, E];
const GAF_ISOLATED: Pattern = ["00101", "01010", "00101", "10001", "11111", E, E];
const GAF_INITIAL: Pattern = ["00101", "01010", "00101", "00001", "11111", E, E];
const LAM_ISOLATED: Pattern = ["00001", "00001", "00001", "10001", "10001", "01110", E];
const LAM_INITIAL: Pattern = ["00010", "00010", "00010", "00010", "11110", E, E];
const LAM_MEDIAL: Pattern = ["00100", "00100", "00100", "00100", "11111", E, E];
const LAM_ALEF: Pattern = ["10001", "10001", "01001", "00101", "00011", E, E];
const MEEM_ISOLATED: Pattern = [E, E, "00110", "01001", "01110", "01000", "01000"];
const MEEM_FINAL: Pattern = [E, E, "00110", "01001", "01111", "01000", "01000"];
const MEEM_INITIAL: Pattern = [E, E, "00110", "01001", "11110", E, E];
const MEEM_MEDIAL: Pattern = [E, E, "00110", "01001", "11111", E, E];
const NOON_ISOLATED: Pattern = [E, "00100", E, "10001", "10001", "01110", E];
const HEH_ISOLATED: Pattern = [E, E, "01110", "10001", "01110", E, E];
const HEH_FINAL: Pattern = [E, E, "01100", "10010", "01111", E, E];
const HEH_INITIAL: Pattern = [E, E, "00110", "01010", "11110", E, E];
const HEH_MEDIAL: Pattern = [E, E, "00100", "01010", "11111", "01010", "00100"];
const WAW: Pattern = [E, E, "00110", "00101", "00011", "00010", "11100"];
const YEH_ISOLATED: Pattern = [E, E, "00110", "01000", "00110", "10001", "01110"];
const YEH_FINAL: Pattern = [E, E, E, E, "00111", "11000", "01111"];
const HAH_ISOLATED: Pattern = [E, E, "11110", "01000", "10000", "10000", "01111"];
const HAH_FINAL: Pattern = [E, E, "11110", "01001", "10001", "10000", "01111"];
const HAH_INITIAL: Pattern = [E, E, "01111", "00100", "11000", E, E];
const HAH_MEDIAL: Pattern = [E, E, "01111", "00101", "11001", E, E];
const HAMZA: Pattern = [E, E, "00110", "01000", "00110", "01100", E];

/** One dot above a bowl or a tooth, in the row clear of the letter. */
const ONE_DOT_ABOVE_TOOTH = { 1: "00100" };
/** Two dots above, side by side. */
const TWO_DOTS_ABOVE = { 1: "01010" };
/** Three dots above, as a triangle. */
const THREE_DOTS_ABOVE = { 0: "00100", 1: "01010" };
/** Three dots below, in one row because only one row is free under the line. */
const THREE_DOTS_BELOW = { 6: "10101" };
/** Two dots below. */
const TWO_DOTS_BELOW = { 6: "01010" };
/** The flat madda over `آ`. */
const MADDA = { 0: "11111" };
/** A hamza over a letter. */
const HAMZA_ABOVE = { 0: "00110" };

/**
 * The two-letter sequence `ل` + `ا` that Arabic writing always fuses into one
 * shape. The shaper treats it as one letter and draws it in one cell.
 */
export const LAM_ALEF_SEQUENCE = "لا";

/**
 * Every letter the font draws, keyed by its Unicode letter (or by
 * {@link LAM_ALEF_SEQUENCE} for the ligature).
 */
const ARABIC_LETTERS: Readonly<Record<string, ArabicLetter>> = {
  ا: rightJoining(ALEF_ISOLATED, ALEF_FINAL),
  آ: rightJoining(withMarks(SHORT_ALEF_ISOLATED, MADDA), withMarks(SHORT_ALEF_FINAL, MADDA)),
  أ: rightJoining(withMarks(SHORT_ALEF_ISOLATED, HAMZA_ABOVE), withMarks(SHORT_ALEF_FINAL, HAMZA_ABOVE)),
  إ: rightJoining(withMarks(ALEF_ISOLATED, { 6: "00110" }), withMarks(ALEF_FINAL, { 6: "00110" })),
  [LAM_ALEF_SEQUENCE]: rightJoining(LAM_ALEF, LAM_ALEF),
  ب: dualJoining(
    withMarks(BOWL, { 6: "00100" }),
    withMarks(BOWL, { 6: "00100" }),
    withMarks(TOOTH_INITIAL, { 6: "00010" }),
    withMarks(TOOTH_MEDIAL, { 6: "00100" }),
  ),
  پ: dualJoining(
    withMarks(BOWL, THREE_DOTS_BELOW),
    withMarks(BOWL, THREE_DOTS_BELOW),
    withMarks(TOOTH_INITIAL, THREE_DOTS_BELOW),
    withMarks(TOOTH_MEDIAL, THREE_DOTS_BELOW),
  ),
  ت: dualJoining(
    withMarks(BOWL, TWO_DOTS_ABOVE),
    withMarks(BOWL, TWO_DOTS_ABOVE),
    withMarks(TOOTH_INITIAL, { 1: "00101" }),
    withMarks(TOOTH_MEDIAL, TWO_DOTS_ABOVE),
  ),
  ث: dualJoining(
    withMarks(BOWL, THREE_DOTS_ABOVE),
    withMarks(BOWL, THREE_DOTS_ABOVE),
    withMarks(TOOTH_INITIAL, { 0: "00010", 1: "00101" }),
    withMarks(TOOTH_MEDIAL, THREE_DOTS_ABOVE),
  ),
  ج: dualJoining(
    withMarks(HAH_ISOLATED, { 4: "00100" }),
    withMarks(HAH_FINAL, { 4: "00100" }),
    withMarks(HAH_INITIAL, { 6: "01000" }),
    withMarks(HAH_MEDIAL, { 6: "01000" }),
  ),
  چ: dualJoining(
    withMarks(HAH_ISOLATED, { 4: "00100", 5: "00101" }),
    withMarks(HAH_FINAL, { 5: "00101" }),
    withMarks(HAH_INITIAL, THREE_DOTS_BELOW),
    withMarks(HAH_MEDIAL, THREE_DOTS_BELOW),
  ),
  ح: dualJoining(HAH_ISOLATED, HAH_FINAL, HAH_INITIAL, HAH_MEDIAL),
  خ: dualJoining(
    withMarks(HAH_ISOLATED, { 0: "00100" }),
    withMarks(HAH_FINAL, { 0: "00100" }),
    withMarks(HAH_INITIAL, { 0: "00100" }),
    withMarks(HAH_MEDIAL, { 0: "00100" }),
  ),
  د: rightJoining(DAL_ISOLATED, DAL_FINAL),
  ذ: rightJoining(withMarks(DAL_ISOLATED, { 0: "01000" }), withMarks(DAL_FINAL, { 0: "01000" })),
  ر: rightJoining(REH_ISOLATED, REH_FINAL),
  ز: rightJoining(withMarks(REH_ISOLATED, { 1: "00010" }), withMarks(REH_FINAL, { 1: "00010" })),
  ژ: rightJoining(
    withMarks(REH_ISOLATED, { 0: "00010", 1: "00101" }),
    withMarks(REH_FINAL, { 1: "00010", 2: "00101" }),
  ),
  س: sameInEveryForm(ArabicJoining.Dual, SEEN),
  ش: sameInEveryForm(ArabicJoining.Dual, withMarks(SEEN, THREE_DOTS_ABOVE)),
  ص: sameInEveryForm(ArabicJoining.Dual, SAD),
  ض: sameInEveryForm(ArabicJoining.Dual, withMarks(SAD, { 0: "00010" })),
  ط: sameInEveryForm(ArabicJoining.Dual, TAH),
  ظ: sameInEveryForm(ArabicJoining.Dual, withMarks(TAH, { 0: "00010" })),
  ع: dualJoining(AIN_ISOLATED, AIN_FINAL, AIN_INITIAL, AIN_MEDIAL),
  غ: dualJoining(
    withMarks(AIN_ISOLATED, { 0: "00010" }),
    withMarks(AIN_FINAL, { 0: "00100" }),
    withMarks(AIN_INITIAL, { 0: "00100" }),
    withMarks(AIN_MEDIAL, { 0: "00100" }),
  ),
  ف: sameInEveryForm(ArabicJoining.Dual, withMarks(FEH, { 0: "00010" })),
  ق: dualJoining(
    withMarks(QAF_ISOLATED, { 0: "00101" }),
    withMarks(QAF_ISOLATED, { 0: "00101" }),
    withMarks(FEH, { 0: "00101" }),
    withMarks(FEH, { 0: "00101" }),
  ),
  ک: dualJoining(KAF_ISOLATED, KAF_ISOLATED, KAF_INITIAL, KAF_INITIAL),
  ك: dualJoining(KAF_ISOLATED, KAF_ISOLATED, KAF_INITIAL, KAF_INITIAL),
  گ: dualJoining(GAF_ISOLATED, GAF_ISOLATED, GAF_INITIAL, GAF_INITIAL),
  ل: dualJoining(LAM_ISOLATED, LAM_ISOLATED, LAM_INITIAL, LAM_MEDIAL),
  م: dualJoining(MEEM_ISOLATED, MEEM_FINAL, MEEM_INITIAL, MEEM_MEDIAL),
  ن: dualJoining(
    NOON_ISOLATED,
    NOON_ISOLATED,
    withMarks(TOOTH_INITIAL, { 1: "00010" }),
    withMarks(TOOTH_MEDIAL, ONE_DOT_ABOVE_TOOTH),
  ),
  ه: dualJoining(HEH_ISOLATED, HEH_FINAL, HEH_INITIAL, HEH_MEDIAL),
  ة: rightJoining(withMarks(HEH_ISOLATED, { 0: "01010" }), withMarks(HEH_FINAL, { 0: "01010" })),
  و: rightJoining(WAW, WAW),
  ؤ: rightJoining(withMarks(WAW, HAMZA_ABOVE), withMarks(WAW, HAMZA_ABOVE)),
  ی: dualJoining(
    YEH_ISOLATED,
    YEH_FINAL,
    withMarks(TOOTH_INITIAL, TWO_DOTS_BELOW),
    withMarks(TOOTH_MEDIAL, TWO_DOTS_BELOW),
  ),
  ي: dualJoining(
    YEH_ISOLATED,
    YEH_FINAL,
    withMarks(TOOTH_INITIAL, TWO_DOTS_BELOW),
    withMarks(TOOTH_MEDIAL, TWO_DOTS_BELOW),
  ),
  ى: dualJoining(YEH_ISOLATED, YEH_FINAL, TOOTH_INITIAL, TOOTH_MEDIAL),
  ئ: dualJoining(
    withMarks(YEH_ISOLATED, { 0: "11000" }),
    YEH_FINAL,
    withMarks(TOOTH_INITIAL, { 1: "00110" }),
    withMarks(TOOTH_MEDIAL, { 1: "00110" }),
  ),
  ء: sameInEveryForm(ArabicJoining.None, HAMZA),
};

/** The letters in code point order: a letter's forms start at `ARABIC_SHAPED_BASE + index * FORM_COUNT`. */
const LETTER_ORDER = Object.keys(ARABIC_LETTERS);

/** Past the last shaped code point. */
const SHAPED_END = ARABIC_SHAPED_BASE + LETTER_ORDER.length * FORM_COUNT;

/**
 * Returns how a letter joins its neighbours.
 *
 * @param letter A Unicode Arabic letter, or {@link LAM_ALEF_SEQUENCE}.
 * @returns The letter's joining type, or `null` when the font does not draw it,
 *   which the shaper treats like a space: it breaks the group.
 */
export function arabicJoiningOf(letter: string): ArabicJoining | null {
  return ARABIC_LETTERS[letter]?.joining ?? null;
}

/**
 * Returns the cell string that draws one letter in one joined form.
 *
 * @param letter A letter that {@link arabicJoiningOf} knows.
 * @param form The form the shaper picked for its place in the word.
 * @returns A one-code-point string from the private-use range, or `null` when
 *   the font does not draw the letter.
 */
export function shapedArabicGlyph(letter: string, form: ArabicForm): string | null {
  const index = LETTER_ORDER.indexOf(letter);
  if (index < 0) return null;
  return String.fromCodePoint(ARABIC_SHAPED_BASE + index * FORM_COUNT + form);
}

/**
 * Reports whether a cell string is one of the shaped forms from
 * {@link shapedArabicGlyph}.
 *
 * @param glyph One cell string.
 * @returns `true` when its code point lies in the shaped private-use range.
 */
export function isShapedArabicGlyph(glyph: string): boolean {
  const codePoint = glyph.codePointAt(0) ?? 0;
  return codePoint >= ARABIC_SHAPED_BASE && codePoint < SHAPED_END;
}

/**
 * Returns the mask of the gap column to the right of a cell.
 *
 * A letter in its final or medial form joins the letter before it, which the
 * display draws in the cell to its right. Lighting the baseline dot in the one
 * blank column between the two cells closes the joining stroke.
 *
 * @param glyph The cell string to the left of the gap.
 * @returns The baseline row bit when `glyph` joins its right neighbour, else `0`.
 */
export function arabicJoinGapMask(glyph: string): number {
  if (!isShapedArabicGlyph(glyph)) return 0;
  const form = ((glyph.codePointAt(0) ?? ARABIC_SHAPED_BASE) - ARABIC_SHAPED_BASE) % FORM_COUNT;
  return form === ArabicForm.Final || form === ArabicForm.Medial ? 1 << ARABIC_BASELINE_ROW : 0;
}

/**
 * Pixel patterns keyed by cell string: every shaped form under its
 * private-use code point, and every plain letter under itself with its
 * isolated shape, so a letter that reaches the matrix unshaped still draws.
 */
export const ARABIC_GLYPHS: Record<string, Pattern> = Object.fromEntries(
  LETTER_ORDER.flatMap((letter, index) => {
    const { forms } = ARABIC_LETTERS[letter];
    const shaped = forms.map((pattern, form) => [
      String.fromCodePoint(ARABIC_SHAPED_BASE + index * FORM_COUNT + form),
      pattern,
    ]);
    return letter === LAM_ALEF_SEQUENCE ? shaped : [...shaped, [letter, forms[ArabicForm.Isolated]]];
  }),
);
