import { describe, expect, it } from "vitest";
import { VfdSectionAlign } from "@/components/ui/VfdDisplayTypes";
import {
  ARABIC_BASELINE_ROW,
  ArabicForm,
  arabicJoinGapMask,
  LAM_ALEF_SEQUENCE,
  shapedArabicGlyph,
} from "@/components/ui/VfdGlyphPatterns/arabic";
import { normalizeLine } from "@/components/ui/vfdDisplayNormalize";
import { toVfdVisualText } from "@/components/ui/vfdRtlText";

/** The cell string of one letter in one form; fails the test when the font lacks the letter. */
function shaped(letter: string, form: ArabicForm): string {
  const glyph = shapedArabicGlyph(letter, form);
  if (glyph === null) throw new Error(`no glyph for ${letter}`);
  return glyph;
}

describe("toVfdVisualText", () => {
  it("leaves text without a right-to-left letter unchanged", () => {
    expect(toVfdVisualText("Oh L'Amour")).toEqual({ text: "Oh L'Amour", rightToLeft: false });
  });

  it("picks the initial, medial and final form inside a word and draws it from the left", () => {
    const { text, rightToLeft } = toVfdVisualText("ببب");
    expect(rightToLeft).toBe(true);
    expect(text).toBe(shaped("ب", ArabicForm.Final) + shaped("ب", ArabicForm.Medial) + shaped("ب", ArabicForm.Initial));
  });

  it("ends a joined group after a letter that only joins backwards", () => {
    expect(toVfdVisualText("بد").text).toBe(shaped("د", ArabicForm.Final) + shaped("ب", ArabicForm.Initial));
    expect(toVfdVisualText("دب").text).toBe(shaped("ب", ArabicForm.Isolated) + shaped("د", ArabicForm.Isolated));
  });

  it("ends a joined group at a zero-width non-joiner, which takes no cell", () => {
    expect(toVfdVisualText("ب\u200Cب").text).toBe(shaped("ب", ArabicForm.Isolated) + shaped("ب", ArabicForm.Isolated));
  });

  it("fuses lam and alef into one cell", () => {
    expect(toVfdVisualText("سلام").text).toBe(
      shaped("م", ArabicForm.Isolated) + shaped(LAM_ALEF_SEQUENCE, ArabicForm.Final) + shaped("س", ArabicForm.Initial),
    );
  });

  it("drops vowel marks without breaking the join", () => {
    expect(toVfdVisualText("بَب").text).toBe(shaped("ب", ArabicForm.Final) + shaped("ب", ArabicForm.Initial));
  });

  it("keeps a Latin word and a number inside Persian text in left-to-right order", () => {
    const persian = toVfdVisualText("سلام").text;
    expect(toVfdVisualText("سلام - Single").text).toBe(`Single - ${persian}`);
    expect(toVfdVisualText("سلام 42").text).toBe(`42 ${persian}`);
  });

  it("mirrors brackets inside right-to-left text", () => {
    const persian = toVfdVisualText("سلام").text;
    expect(toVfdVisualText("(سلام)").text).toBe(`(${persian})`);
  });

  it("reverses a Hebrew word inside a Latin title without turning the title around", () => {
    expect(toVfdVisualText("Song שלום")).toEqual({ text: "Song םולש", rightToLeft: false });
    expect(toVfdVisualText("שלום Song")).toEqual({ text: "Song םולש", rightToLeft: true });
  });
});

describe("arabicJoinGapMask", () => {
  it("lights the baseline dot right of a letter that joins the letter to its right", () => {
    const baseline = 1 << ARABIC_BASELINE_ROW;
    expect(arabicJoinGapMask(shaped("ب", ArabicForm.Final))).toBe(baseline);
    expect(arabicJoinGapMask(shaped("ب", ArabicForm.Medial))).toBe(baseline);
    expect(arabicJoinGapMask(shaped("ب", ArabicForm.Initial))).toBe(0);
    expect(arabicJoinGapMask(shaped("ب", ArabicForm.Isolated))).toBe(0);
    expect(arabicJoinGapMask("A")).toBe(0);
  });
});

describe("normalizeLine for right-to-left text", () => {
  it("places right-to-left text at the right edge when the row aligns to its start", () => {
    const row = normalizeLine(0, { content: "سلام" });
    expect(row.align).toBe(VfdSectionAlign.Right);
    expect(row.rightToLeft).toBe(true);
    expect(row.content).toBe(toVfdVisualText("سلام").text);

    const section = normalizeLine(0, { sections: [{ content: "سلام", align: VfdSectionAlign.Left }] }).sections?.[0];
    expect(section?.align).toBe(VfdSectionAlign.Right);
    expect(section?.rightToLeft).toBe(true);
  });

  it("keeps a centered row centered and a Latin row at the left", () => {
    expect(normalizeLine(0, { content: "سلام", align: VfdSectionAlign.Center }).align).toBe(VfdSectionAlign.Center);
    const latin = normalizeLine(0, { content: "READY" });
    expect(latin.align).toBe(VfdSectionAlign.Left);
    expect(latin.rightToLeft).toBe(false);
  });
});
