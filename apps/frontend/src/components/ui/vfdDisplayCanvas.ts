import type { ReactNode } from "react";
import {
  type NormalizedVfdLine,
  VfdBarAnchor,
  VfdBrightness,
  type VfdCanvasColors,
  type VfdCanvasPixelColumn,
  type VfdCanvasRenderState,
  type VfdMarqueeMode,
  type VfdOverlayRuntimeState,
  type VfdPixelBarSegment,
  VfdSectionAlign,
} from "@/components/ui/VfdDisplayTypes";
import { EMPTY_CELL, glyphPatternFor, SPECTRUM_GLYPH_LEVELS } from "@/components/ui/VfdGlyphPatterns";
import { arabicJoinGapMask } from "@/components/ui/VfdGlyphPatterns/arabic";
import {
  VFD_BAND_HEIGHT,
  VFD_CELL_COLUMNS,
  VFD_DOT_PITCH,
  VFD_FULL_COLUMN_MASK,
  VFD_GLYPH_COLUMNS,
  VFD_GLYPH_ROWS,
  VFD_PIXEL_SIZE,
  VFD_ROW_GAP,
  vfdColumnCountForCells,
  vfdDisplayHeight,
  vfdRowWidth,
} from "@/components/ui/vfdDisplayGeometry";
import {
  defaultMarqueeMode,
  marqueeStateFor,
  pruneUntouchedMarqueeStates,
  shouldMarquee,
} from "@/components/ui/vfdDisplayMarquee";
import { normalizeLine, resolveSectionCells } from "@/components/ui/vfdDisplayNormalize";
import { mergeOverlayColumns, overlayProgress, scrollOutStartColumn } from "@/components/ui/vfdDisplayOverlay";
import { rowPulseAlpha } from "@/components/ui/vfdDisplayPulse";

/**
 * Reduces one column of a glyph pattern into a 7-bit row mask.
 *
 * The pattern is a 7-row array of 5-character strings where `"1"` means
 * "lit" and `"0"` means "unlit". The caller picks a column index; this
 * helper walks all rows of that column and sets the matching bit of the
 * returned mask.
 */
function patternColumnMask(pattern: readonly string[], column: number): number {
  return pattern.reduce((mask, rowPattern, row) => {
    if (rowPattern[column] !== "1") return mask;
    return mask | (1 << row);
  }, 0);
}

/** Empty pixel column with the row's phosphor brightness, used as padding fill. */
function blankCanvasColumn(brightness: VfdBrightness): VfdCanvasPixelColumn {
  return { mask: 0, brightness };
}

/**
 * Allocates a buffer of `columnCount` blank columns at the given brightness,
 * clamped to at least one column. The shared starting point for every row/
 * section buffer that begins empty before glyph or bar columns are written in.
 *
 * @param columnCount - Final column width (already converted from cells); values
 *   below 1 are clamped up so a buffer is never zero-length.
 * @param brightness - Phosphor brightness applied to every blank column.
 * @returns A fresh array of blank pixel columns.
 */
function blankColumnBuffer(columnCount: number, brightness: VfdBrightness): VfdCanvasPixelColumn[] {
  return Array.from({ length: Math.max(1, columnCount) }, () => blankCanvasColumn(brightness));
}

/**
 * Materialises a fixed-width window over a source column buffer: column `i` of
 * the result is `source[i + offset]`, or a blank column where that index is out
 * of range. Used for both marquee scrolling (positive offset) and the scroll-out
 * overlay projection (negative offset).
 *
 * @param source - Source pixel columns to window over.
 * @param length - Number of columns the window must produce.
 * @param offset - Added to the result index to index `source` (negative shifts right).
 * @param brightness - Phosphor brightness for out-of-range blank fill.
 * @returns A buffer of exactly `length` columns.
 */
function windowColumns(
  source: VfdCanvasPixelColumn[],
  length: number,
  offset: number,
  brightness: VfdBrightness,
): VfdCanvasPixelColumn[] {
  return Array.from({ length }, (_, index) => source[index + offset] ?? blankCanvasColumn(brightness));
}

/**
 * Builds the 5 pixel columns of one glyph cell.
 *
 * Resolves the pattern through the glyph lookup, then applies a spectrum-cap
 * highlight when the section is rendered at `bright` and the glyph is one
 * of the spectrum levels. The cap pixel takes the row mask of the topmost
 * lit row at this spectrum height; the rest of the column renders at the
 * dim phosphor, so the cap reads as a brighter "head" on top of a trailing
 * column without needing two separate render passes.
 */
function glyphCanvasPixelColumns(glyph: string, brightness: VfdBrightness): VfdCanvasPixelColumn[] {
  const pattern = glyphPatternFor(glyph);
  const spectrumLevel = SPECTRUM_GLYPH_LEVELS[glyph];
  const highlightSpectrumCap = brightness === VfdBrightness.Bright && spectrumLevel !== undefined && spectrumLevel > 0;
  const capRowMask = highlightSpectrumCap ? 1 << (VFD_GLYPH_ROWS - spectrumLevel) : 0;

  return Array.from({ length: VFD_GLYPH_COLUMNS }, (_, column) => {
    const mask = patternColumnMask(pattern, column);
    if (!highlightSpectrumCap) return { mask, brightness };
    return {
      mask: mask & capRowMask,
      brightness,
      secondaryMask: mask & ~capRowMask,
      secondaryBrightness: VfdBrightness.Dim,
    };
  });
}

/**
 * Concatenates several glyph cells into a contiguous pixel-column buffer,
 * inserting an inter-cell spacing column after every cell except the last.
 * The spacing column stays dark, except on the baseline between two joined
 * Arabic letters, where it closes the joining stroke.
 * This is the layer that turns "5 cells, 5 glyphs each" into the
 * "5*6-1 = 29 columns" the renderer actually draws.
 */
function glyphCellsToCanvasPixelColumns(cells: string[], brightness: VfdBrightness): VfdCanvasPixelColumn[] {
  return cells.flatMap((glyph, index) => {
    const columns = glyphCanvasPixelColumns(glyph, brightness);
    if (index < cells.length - 1) columns.push({ mask: arabicJoinGapMask(glyph), brightness });
    return columns;
  });
}

/**
 * Produces the natural pixel-column representation of a content string, in
 * its full unaligned length. Used by callers that want to measure overflow
 * or scroll long content, not by the row-fitting layout path.
 */
function contentCanvasPixelColumns(content: string, brightness: VfdBrightness): VfdCanvasPixelColumn[] {
  if (content === EMPTY_CELL) return [];
  return glyphCellsToCanvasPixelColumns(Array.from(content), brightness);
}

/**
 * Renders a content string into a fixed-width column buffer, applying the
 * section's alignment.
 *
 * The string is clipped to the visible cell count, keeping the cells where
 * reading starts: the left end, or the right end for right-to-left text. It
 * is then padded with empty cells on the appropriate side so the cell
 * array is always exactly
 * `visibleCells` long before the glyph-to-column expansion runs.
 */
function layoutStringCanvasPixelColumns(
  content: string,
  visibleCells: number,
  align: VfdSectionAlign,
  brightness: VfdBrightness,
  rightToLeft: boolean,
): VfdCanvasPixelColumn[] {
  const allChars = content === EMPTY_CELL ? [] : Array.from(content);
  const chars = rightToLeft ? allChars.slice(-visibleCells) : allChars.slice(0, visibleCells);
  const startIndex =
    align === VfdSectionAlign.Center
      ? Math.max(0, Math.floor((visibleCells - chars.length) / 2))
      : align === VfdSectionAlign.Right
        ? Math.max(0, visibleCells - chars.length)
        : 0;
  const cells = Array.from({ length: visibleCells }, (_, index) => chars[index - startIndex] ?? EMPTY_CELL);
  return glyphCellsToCanvasPixelColumns(cells, brightness);
}

/**
 * Renders one or more pixel bar segments into a fresh column buffer of length
 * `totalColumns`. Trail columns get `trailBrightness`, the leading peak
 * column gets `peakBrightness`. Coordinates are local to the section and
 * include inter-cell spacing columns so the bar can flow across cell
 * boundaries without visible glyph gaps. Out-of-range bars are clamped or
 * skipped silently.
 */
function pixelBarsToCanvasColumns(
  bars: VfdPixelBarSegment[],
  totalColumns: number,
  fallbackBrightness: VfdBrightness,
): VfdCanvasPixelColumn[] {
  const columns: VfdCanvasPixelColumn[] = blankColumnBuffer(totalColumns, fallbackBrightness);
  for (const bar of bars) {
    const trailBrightness = bar.trailBrightness ?? VfdBrightness.Dim;
    const peakBrightness = bar.peakBrightness ?? VfdBrightness.Bright;
    const rowMask = bar.rowMask ?? VFD_FULL_COLUMN_MASK;
    if (rowMask === 0) continue;
    const start = Math.max(0, Math.min(columns.length - 1, bar.startColumn));
    const end = Math.max(start, Math.min(columns.length - 1, bar.endColumn));
    const trackSize = end - start + 1;
    const fill = Math.max(0, Math.min(trackSize, Math.floor(bar.fillColumns)));
    if (fill <= 0) continue;

    const peakColumn = bar.anchor === VfdBarAnchor.Left ? start + fill - 1 : end - fill + 1;
    const trailStart = bar.anchor === VfdBarAnchor.Left ? start : end - fill + 2;
    const trailEnd = bar.anchor === VfdBarAnchor.Left ? start + fill - 2 : end;
    for (let column = trailStart; column <= trailEnd; column += 1) {
      columns[column] = { mask: rowMask, brightness: trailBrightness };
    }
    columns[peakColumn] = { mask: rowMask, brightness: peakBrightness };
  }
  return columns;
}

/**
 * Returns the visible window of a scrolled content string starting at
 * `columnOffset`. Columns past the end of the source buffer are filled
 * with blank columns so the visible width is always exactly the section's
 * column count, even when the marquee is at rest near an edge.
 */
function scrolledCanvasPixelColumns(
  content: string,
  brightness: VfdBrightness,
  visibleCells: number,
  columnOffset: number,
): VfdCanvasPixelColumn[] {
  const sourceColumns = contentCanvasPixelColumns(content, brightness);
  const visibleColumns = vfdColumnCountForCells(visibleCells);
  return windowColumns(sourceColumns, visibleColumns, columnOffset, brightness);
}

/**
 * Builds the full pixel-column buffer for one row, dispatching between the
 * "single content" and "sectioned" code paths.
 *
 * For sectioned rows it first allocates cells via {@link resolveSectionCells},
 * then iterates the sections and writes either glyph columns (default) or
 * pixel-bar columns (when `pixelBars` is set) into the per-section slot of
 * the row buffer.
 *
 * Reports whether at least one section is currently animating its marquee
 * so the canvas pipeline can request the next animation frame.
 */
function lineCanvasColumns(
  line: Pick<NormalizedVfdLine, "content" | "sections" | "align" | "marquee" | "brightness" | "rightToLeft">,
  cellCount: number,
  rowIndex: number,
  state: VfdCanvasRenderState,
  now: number,
): { columns: VfdCanvasPixelColumn[]; hasActiveMarquee: boolean; touchedMarqueeKeys: Set<string> } {
  const rowColumns = blankColumnBuffer(vfdColumnCountForCells(cellCount), line.brightness);
  let hasActiveMarquee = false;
  // Marquee keys this row referenced this frame. The key embeds the content
  // string, so every new track mints fresh keys; drawVfdCanvas prunes the keys
  // NOT touched this frame so the marqueeStates map cannot grow without bound.
  const touchedMarqueeKeys = new Set<string>();

  const writeColumns = (startColumn: number, sourceColumns: VfdCanvasPixelColumn[]) => {
    sourceColumns.forEach((column, index) => {
      const targetIndex = startColumn + index;
      if (targetIndex >= 0 && targetIndex < rowColumns.length) rowColumns[targetIndex] = column;
    });
  };

  const sectionColumns = (
    content: ReactNode,
    visibleCells: number,
    align: VfdSectionAlign,
    marquee: VfdMarqueeMode | undefined,
    brightness: VfdBrightness,
    marqueeKey: string,
    rightToLeft: boolean,
  ) => {
    if (typeof content !== "string" || visibleCells <= 0) {
      return blankColumnBuffer(vfdColumnCountForCells(Math.max(1, visibleCells)), brightness);
    }

    const effectiveMarquee = defaultMarqueeMode(content, marquee);
    const selection =
      line === state.lines[rowIndex] && content === (line.sections?.[0]?.content ?? line.content)
        ? state.selectionRows?.get(rowIndex)
        : undefined;
    const animateMarquee =
      (!state.prefersReducedMotion || selection) &&
      shouldMarquee(content, effectiveMarquee, visibleCells) &&
      contentCanvasPixelColumns(content, brightness).length > vfdColumnCountForCells(visibleCells);

    if (!animateMarquee) return layoutStringCanvasPixelColumns(content, visibleCells, align, brightness, rightToLeft);

    const sourceColumns = contentCanvasPixelColumns(content, brightness);
    const overflowColumns = Math.max(0, sourceColumns.length - vfdColumnCountForCells(visibleCells));
    touchedMarqueeKeys.add(marqueeKey);
    // During a drag or touch selection the browser owns horizontal scrolling.
    // Paint the same viewport, including when dragging past either visible edge.
    const range = selection?.ownerDocument.getSelection();
    const selecting =
      selection &&
      (selection.matches(":active") || (range && !range.isCollapsed && selection.contains(range.anchorNode)));
    const previous = state.marqueeStates.get(marqueeKey);
    const previousOffset = previous?.offset;
    if (previous && (selecting || state.prefersReducedMotion)) previous.previousFrameTime = null;
    const marqueeState = marqueeStateFor(state, marqueeKey, now, overflowColumns);
    hasActiveMarquee = !state.prefersReducedMotion;
    if (selection) {
      if (selecting) {
        marqueeState.offset = Math.min(overflowColumns, Math.round(Math.abs(selection.scrollLeft) / VFD_DOT_PITCH));
      } else {
        if (state.prefersReducedMotion) marqueeState.offset = 0;
        if (state.prefersReducedMotion || previousOffset !== marqueeState.offset) {
          selection.scrollLeft = marqueeState.offset * VFD_DOT_PITCH * (rightToLeft ? -1 : 1);
        }
      }
    }
    // Right-to-left text starts at its right end, so its marquee runs mirrored.
    const offset = rightToLeft ? overflowColumns - marqueeState.offset : marqueeState.offset;
    return scrolledCanvasPixelColumns(content, brightness, visibleCells, offset);
  };

  if (!line.sections?.length) {
    writeColumns(
      0,
      sectionColumns(
        line.content,
        cellCount,
        line.align,
        line.marquee,
        line.brightness,
        `row:${rowIndex}:${line.content}`,
        line.rightToLeft,
      ),
    );
    return { columns: rowColumns, hasActiveMarquee, touchedMarqueeKeys };
  }

  const sectionCells = resolveSectionCells(line.sections, cellCount);
  let cellCursor = 0;
  line.sections.forEach((section, sectionIndex) => {
    const cells = sectionCells[sectionIndex] ?? 0;
    if (cells <= 0) return;
    const brightness = section.brightness ?? line.brightness;
    const startColumn = cellCursor * VFD_CELL_COLUMNS;
    if (section.pixelBars && section.pixelBars.length > 0) {
      writeColumns(startColumn, pixelBarsToCanvasColumns(section.pixelBars, vfdColumnCountForCells(cells), brightness));
    } else {
      writeColumns(
        startColumn,
        sectionColumns(
          section.content,
          cells,
          section.align,
          section.marquee,
          brightness,
          `row:${rowIndex}:section:${section.key}:${typeof section.content === "string" ? section.content : sectionIndex}`,
          section.rightToLeft,
        ),
      );
    }
    cellCursor += cells;
  });

  return { columns: rowColumns, hasActiveMarquee, touchedMarqueeKeys };
}

/**
 * Paints one row's pixel-column buffer into the canvas context.
 *
 * Iterates the columns once and tracks the active fill style across pixels
 * so the canvas state only switches when the brightness bucket changes;
 * this keeps the per-frame `fillStyle` writes down to a handful. The
 * `matrixRowOffset` shifts the rendered pixel rows vertically inside the
 * row band, used by the line-swap transition to scroll the previous and
 * current line past each other.
 */
function drawCanvasPixelColumns(
  ctx: CanvasRenderingContext2D,
  columns: VfdCanvasPixelColumn[],
  rowTop: number,
  matrixRowOffset: number,
  colors: VfdCanvasColors,
) {
  let activeBrightness: VfdBrightness | null = null;

  const drawColumnMask = (columnIndex: number, mask: number, brightness: VfdBrightness) => {
    if (mask === 0) return;
    if (activeBrightness !== brightness) {
      activeBrightness = brightness;
      ctx.fillStyle = colors[brightness];
    }

    for (let row = 0; row < VFD_GLYPH_ROWS; row += 1) {
      if (!((mask >> row) & 1)) continue;
      const y = rowTop + (row + matrixRowOffset) * VFD_DOT_PITCH;
      ctx.fillRect(columnIndex * VFD_DOT_PITCH, y, VFD_PIXEL_SIZE, VFD_PIXEL_SIZE);
    }
  };

  columns.forEach((column, columnIndex) => {
    if (column.secondaryMask !== undefined && column.secondaryBrightness) {
      drawColumnMask(columnIndex, column.secondaryMask, column.secondaryBrightness);
    }
    drawColumnMask(columnIndex, column.mask, column.brightness);
  });
}

/**
 * Builds the merged pixel-column buffer for a row that has a scroll-out overlay
 * in flight: the overlay glyph buffer projected to its time-dependent start
 * column, composited BEHIND the row's foreground columns.
 *
 * The overlay is occluded solidly within the foreground's lit span so the
 * standing text reads as opaque, then shows through outside that span as it
 * scrolls sideways. An empty foreground row yields `textFirst = 0` /
 * `textLast = -1`, which makes the occlusion span vacuously empty so the
 * overlay shows through a blank row.
 *
 * @param overlay - The running overlay runtime state for this row.
 * @param foregroundColumns - The row's normal (foreground) pixel columns.
 * @param now - Current `performance.now()` timestamp driving the progress.
 * @returns The merged column buffer plus `done` (true once progress reaches 1).
 */
function overlayMergedColumns(
  overlay: VfdOverlayRuntimeState,
  foregroundColumns: VfdCanvasPixelColumn[],
  now: number,
): { columns: VfdCanvasPixelColumn[]; done: boolean } {
  const progress = overlayProgress(overlay, now);
  const overlaySource = contentCanvasPixelColumns(overlay.text, VfdBrightness.Bright);
  const start = scrollOutStartColumn(overlay.direction, progress, foregroundColumns.length, overlaySource.length);
  const overlayColumns = windowColumns(overlaySource, foregroundColumns.length, -start, VfdBrightness.Bright);
  // Lit span of the foreground = the inclusive range the standing text occupies.
  // An empty row leaves `textFirst = 0` / `textLast = -1`, an empty span, so the
  // overlay is never occluded and shows through the blank row.
  const litIndices = foregroundColumns.flatMap((column, index) => (column.mask !== 0 ? [index] : []));
  const textFirst = litIndices[0] ?? 0;
  const textLast = litIndices.at(-1) ?? -1;
  return {
    columns: mergeOverlayColumns(foregroundColumns, overlayColumns, textFirst, textLast),
    done: progress >= 1,
  };
}

/**
 * Renders the whole VFD frame onto the canvas, returning whether any
 * animation is still in flight so the caller knows whether to request the
 * next animation frame.
 *
 * Sequence per call:
 *
 * 1. Resync the canvas backing-store size with the configured matrix and
 *    the current devicePixelRatio.
 * 2. For every row: draw the dim "ghost" matrix first, then clip to the
 *    row band so the line-swap transition cannot bleed past the row, and
 *    apply the row's pulse alpha to everything drawn after the ghost matrix.
 * 3. If the row has a transition in progress, render both the previous and
 *    the current line shifted vertically by the transition progress.
 * 4. Otherwise render the current line, compositing a scroll-out overlay
 *    behind it when one is in flight.
 *
 * Returns `true` when at least one transition is still incomplete, at least
 * one scroll-out overlay is in flight, at least one row is pulsing, or at
 * least one marquee section is still animating.
 */
export function drawVfdCanvas(
  canvas: HTMLCanvasElement,
  state: VfdCanvasRenderState,
  colors: VfdCanvasColors,
  now: number,
): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const width = vfdRowWidth(state.cellCount);
  const height = vfdDisplayHeight(state.rowCount);
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const backingWidth = Math.max(1, Math.round(width * ratio));
  const backingHeight = Math.max(1, Math.round(height * ratio));

  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, height);

  let hasActiveMarquee = false;
  // Union of marquee keys every row referenced this frame; entries in
  // state.marqueeStates that are NOT in here are pruned after the row loop.
  const touchedMarqueeKeys = new Set<string>();
  const ghostColumns = Array.from({ length: vfdColumnCountForCells(state.cellCount) }, () => ({
    mask: VFD_FULL_COLUMN_MASK,
    brightness: VfdBrightness.Ghost,
  }));

  for (let rowIndex = 0; rowIndex < state.rowCount; rowIndex += 1) {
    const rowTop = rowIndex * (VFD_BAND_HEIGHT + VFD_ROW_GAP);
    drawCanvasPixelColumns(ctx, ghostColumns, rowTop, 0, colors);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, rowTop, width, VFD_BAND_HEIGHT);
    ctx.clip();
    // Set after the ghost matrix is drawn, so a pulse dims only the lit pixels;
    // `ctx.restore()` below returns the next row to full alpha.
    ctx.globalAlpha = rowPulseAlpha(state, rowIndex, now);

    const line = state.lines[rowIndex] ?? normalizeLine(rowIndex, undefined);
    const transition = state.transitions.get(rowIndex);
    if (transition && !state.prefersReducedMotion) {
      const progress = Math.min(1, Math.max(0, (now - transition.startedAt) / transition.durationMs));
      const stepCount = VFD_GLYPH_ROWS + 1;
      const step = Math.min(stepCount, Math.floor(progress * stepCount));
      const previous = lineCanvasColumns(transition.previous, state.cellCount, rowIndex, state, now);
      const current = lineCanvasColumns(line, state.cellCount, rowIndex, state, now);
      hasActiveMarquee = hasActiveMarquee || previous.hasActiveMarquee || current.hasActiveMarquee;
      for (const key of previous.touchedMarqueeKeys) touchedMarqueeKeys.add(key);
      for (const key of current.touchedMarqueeKeys) touchedMarqueeKeys.add(key);
      drawCanvasPixelColumns(ctx, previous.columns, rowTop, step, colors);
      drawCanvasPixelColumns(ctx, current.columns, rowTop, -stepCount + step, colors);
      if (progress >= 1) state.transitions.delete(rowIndex);
    } else {
      const current = lineCanvasColumns(line, state.cellCount, rowIndex, state, now);
      hasActiveMarquee = hasActiveMarquee || current.hasActiveMarquee;
      for (const key of current.touchedMarqueeKeys) touchedMarqueeKeys.add(key);
      const overlay = state.overlays.get(rowIndex);
      if (overlay && !state.prefersReducedMotion) {
        const { columns, done } = overlayMergedColumns(overlay, current.columns, now);
        drawCanvasPixelColumns(ctx, columns, rowTop, 0, colors);
        if (done) state.overlays.delete(rowIndex);
      } else {
        if (overlay) state.overlays.delete(rowIndex);
        drawCanvasPixelColumns(ctx, current.columns, rowTop, 0, colors);
      }
    }

    ctx.restore();
  }

  // Prune marquee states no row referenced this frame so the content-keyed map
  // cannot accumulate entries from past tracks (see the helper's contract).
  pruneUntouchedMarqueeStates(state.marqueeStates, touchedMarqueeKeys);

  return state.transitions.size > 0 || state.overlays.size > 0 || state.pulses.size > 0 || hasActiveMarquee;
}
