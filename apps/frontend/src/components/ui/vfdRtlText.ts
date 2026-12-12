/**
 * Turns text in a right-to-left script into the string the VFD draws.
 *
 * The matrix draws a string cell by cell from left to right. A Persian, Arabic
 * or Hebrew string arrives in reading order, so before it reaches the matrix
 * its Arabic letters take the form their place in the word asks for, and the
 * whole string is put into the order it is seen in, from left to right.
 */
import {
  ArabicForm,
  ArabicJoining,
  arabicJoiningOf,
  isShapedArabicGlyph,
  LAM_ALEF_SEQUENCE,
  shapedArabicGlyph,
} from "@/components/ui/VfdGlyphPatterns/arabic";

/** A letter of the Hebrew or the Arabic block, which read from right to left. */
const RIGHT_TO_LEFT_LETTER = /[\u05D0-\u05F2\u0620-\u064A\u066E-\u06D3\u06D5\u06EE\u06EF\u06FA-\u06FF]/u;

/**
 * A letter of any other script, or a numeral that is not a decimal digit
 * (such as `Ⅻ`), which read from left to right.
 */
const LEFT_TO_RIGHT_CHARACTER = /[\p{L}\p{Nl}\p{No}]/u;

/**
 * A decimal digit of any script: the Latin `0` to `9`, the Persian `۰` to `۹`
 * and the Arabic-Indic `٠` to `٩` among them. A digit has no direction of its
 * own; a number takes the direction of the letter before it, and its digits
 * always read from left to right.
 */
const DIGIT = /\p{Nd}/u;

/**
 * Signs that stay part of a number when they stand between two digits, as
 * the `:` in `3:27`, the `.` in `2.5`, the `-` in `1990-2000`, the Arabic
 * decimal separator in `۳٫۵` and the Arabic thousands separator in `۱٬۰۰۰`.
 */
const NUMBER_SEPARATOR = /[.,:/+\-٫٬]/u;

/**
 * Marks the matrix does not draw: the Hebrew points and cantillation, and the
 * Arabic vowel signs and the superscript alef. They sit on a letter without
 * taking a cell, and they do not break a joined group.
 */
const UNDRAWN_MARK = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u064B-\u065F\u0670]/gu;

/** The zero-width non-joiner, which ends a joined group without a space. */
const ZERO_WIDTH_NON_JOINER = "\u200C";

/** The alef that fuses with a preceding `ل` into {@link LAM_ALEF_SEQUENCE}. */
const ALEF = "ا";

/** The lam that starts {@link LAM_ALEF_SEQUENCE}. */
const LAM = "ل";

/** Brackets that point the other way inside a right-to-left run. */
const MIRRORED_IN_RIGHT_TO_LEFT: Readonly<Record<string, string>> = {
  "(": ")",
  ")": "(",
  "[": "]",
  "]": "[",
  "{": "}",
  "}": "{",
  "<": ">",
  ">": "<",
};

/**
 * Reading direction of a character or a run.
 *
 * - `LeftToRight`: Latin, Greek and Cyrillic letters.
 * - `RightToLeft`: Hebrew and Arabic letters.
 *
 * A number takes one of the two from the letter before it.
 */
const Direction = { LeftToRight: "ltr", RightToLeft: "rtl" } as const;
type Direction = (typeof Direction)[keyof typeof Direction];

/** A string as the matrix draws it. */
export interface VfdVisualText {
  /** The cells from left to right. Arabic letters are replaced by their shaped forms. */
  text: string;
  /**
   * Whether the text reads from right to left, which it does when its first
   * letter does. The row then aligns to the right and its marquee starts at
   * the right end.
   */
  rightToLeft: boolean;
}

/**
 * Returns the reading direction of one character.
 *
 * @param character One code point; a shaped Arabic form counts as the
 *   right-to-left letter it draws.
 * @returns The direction of a letter, or `null` for a digit, a space, a
 *   punctuation mark or a symbol, whose direction comes from its neighbors.
 */
function directionOf(character: string): Direction | null {
  if (RIGHT_TO_LEFT_LETTER.test(character) || isShapedArabicGlyph(character)) return Direction.RightToLeft;
  if (LEFT_TO_RIGHT_CHARACTER.test(character)) return Direction.LeftToRight;
  return null;
}

/**
 * Splits text into the units the shaper places: a single character, or the
 * fused {@link LAM_ALEF_SEQUENCE}.
 */
function shapingUnits(text: string): string[] {
  const characters = Array.from(text);
  const units: string[] = [];
  for (let index = 0; index < characters.length; index += 1) {
    if (characters[index] === LAM && characters[index + 1] === ALEF) {
      units.push(LAM_ALEF_SEQUENCE);
      index += 1;
    } else {
      units.push(characters[index]);
    }
  }
  return units;
}

/**
 * Replaces every Arabic letter by the shaped form its place in the word asks
 * for, in reading order.
 *
 * A letter joins the one before it when that one joins forward (only a
 * dual-joining letter does), and it joins the one after it when it joins
 * forward itself and the next one joins at all. Any character the font has
 * no Arabic letter for, a space or a zero-width non-joiner included, ends the
 * group. The zero-width non-joiner takes no cell.
 *
 * @param text Text in reading order, with undrawn marks already removed.
 * @returns The same text with each Arabic letter replaced by one shaped cell.
 */
function shapeArabic(text: string): string {
  const units = shapingUnits(text);
  return units
    .map((unit, index) => {
      if (unit === ZERO_WIDTH_NON_JOINER) return "";
      const joining = arabicJoiningOf(unit);
      if (joining === null) return unit;
      const previous = index > 0 ? arabicJoiningOf(units[index - 1]) : null;
      const next = index < units.length - 1 ? arabicJoiningOf(units[index + 1]) : null;
      const joinsPrevious = previous === ArabicJoining.Dual && joining !== ArabicJoining.None;
      const joinsNext = joining === ArabicJoining.Dual && next !== null && next !== ArabicJoining.None;
      const form = joinsPrevious
        ? joinsNext
          ? ArabicForm.Medial
          : ArabicForm.Final
        : joinsNext
          ? ArabicForm.Initial
          : ArabicForm.Isolated;
      return shapedArabicGlyph(unit, form) ?? unit;
    })
    .join("");
}

/**
 * Marks which characters belong to a number: every digit, and a
 * {@link NUMBER_SEPARATOR} with a digit on both sides.
 *
 * @param characters The text in reading order, one code point per entry.
 * @returns One flag per character, `true` where the character is part of a number.
 */
function numberMembership(characters: readonly string[]): boolean[] {
  const isDigit = (character: string | undefined) => character !== undefined && DIGIT.test(character);
  return characters.map(
    (character, index) =>
      isDigit(character) ||
      (NUMBER_SEPARATOR.test(character) && isDigit(characters[index - 1]) && isDigit(characters[index + 1])),
  );
}

/**
 * Draws a right-to-left run: its characters reversed and its brackets
 * mirrored, while each number inside it keeps its digits from left to right.
 *
 * @param cells The run in reading order, each character with its number flag.
 * @returns The run's characters from left to right.
 */
function drawRightToLeftRun(cells: readonly { character: string; inNumber: boolean }[]): string[] {
  const groups: { inNumber: boolean; characters: string[] }[] = [];
  for (const { character, inNumber } of cells) {
    const current = groups.at(-1);
    if (current?.inNumber === inNumber) current.characters.push(character);
    else groups.push({ inNumber, characters: [character] });
  }
  return groups
    .toReversed()
    .flatMap((group) =>
      group.inNumber
        ? group.characters
        : group.characters.toReversed().map((character) => MIRRORED_IN_RIGHT_TO_LEFT[character] ?? character),
    );
}

/**
 * Puts text from reading order into the order it is seen in, from left to right.
 *
 * A simplified form of the Unicode bidirectional algorithm, enough for one
 * line of a title. A number takes the direction of the letter before it, or
 * the direction of the whole text when no letter precedes it. A space or a
 * mark between two letters or numbers of the same direction joins their run,
 * and any other one follows the whole text. Runs are then laid out in the
 * text's direction, and the characters inside a right-to-left run are
 * reversed, so a Latin word or a number inside Persian text still reads from
 * left to right. Unlike the full algorithm, Arabic-Indic and Persian digits
 * are treated alike.
 *
 * @param characters The text in reading order, one code point per entry.
 * @param base The direction of the whole text.
 * @returns The characters from left to right.
 */
function visualOrder(characters: readonly string[], base: Direction): string {
  const letters = characters.map(directionOf);
  const inNumber = numberMembership(characters);
  const strong = letters.map((direction, index) => {
    if (!inNumber[index]) return direction;
    return letters.slice(0, index).findLast((value) => value !== null) ?? base;
  });
  const resolved = strong.map((direction, index) => {
    if (direction) return direction;
    const before = strong.slice(0, index).findLast((value) => value !== null);
    const after = strong.slice(index + 1).find((value) => value !== null);
    return before && before === after ? before : base;
  });

  const runs: { direction: Direction; cells: { character: string; inNumber: boolean }[] }[] = [];
  characters.forEach((character, index) => {
    const direction = resolved[index];
    const cell = { character, inNumber: inNumber[index] };
    const current = runs.at(-1);
    if (current?.direction === direction) current.cells.push(cell);
    else runs.push({ direction, cells: [cell] });
  });

  const drawnRuns = runs.map((run) =>
    run.direction === Direction.RightToLeft ? drawRightToLeftRun(run.cells) : run.cells.map((cell) => cell.character),
  );
  return (base === Direction.RightToLeft ? drawnRuns.toReversed() : drawnRuns).flat().join("");
}

/**
 * Returns the string the VFD draws for a piece of text.
 *
 * Text without a Hebrew or Arabic letter comes back unchanged. Otherwise the
 * undrawn marks are removed, the Arabic letters are shaped, and the result is
 * put into left-to-right drawing order.
 *
 * @param text Text in reading order, as it comes from the catalog.
 * @returns The cells from left to right, and whether the text reads from right to left.
 */
export function toVfdVisualText(text: string): VfdVisualText {
  if (!RIGHT_TO_LEFT_LETTER.test(text)) return { text, rightToLeft: false };
  const shaped = shapeArabic(text.replace(UNDRAWN_MARK, ""));
  const characters = Array.from(shaped);
  const firstStrong = Array.from(text)
    .map(directionOf)
    .find((direction) => direction !== null);
  const base = firstStrong ?? Direction.LeftToRight;
  return { text: visualOrder(characters, base), rightToLeft: base === Direction.RightToLeft };
}
