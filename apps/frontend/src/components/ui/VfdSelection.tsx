import { type RefObject, useEffect } from "react";
import type { NormalizedVfdLine, VfdCanvasRenderState, VfdDisplayLine } from "@/components/ui/VfdDisplayTypes";
import { VFD_CELL_COLUMNS, VFD_DOT_PITCH } from "@/components/ui/vfdDisplayGeometry";
import { resolveSectionCells, stringLength } from "@/components/ui/vfdDisplayNormalize";

interface VfdSelectionProps {
  lines: VfdDisplayLine[];
  normalized: NormalizedVfdLine[];
  cells: number;
  state: RefObject<VfdCanvasRenderState>;
  requestDraw: RefObject<(() => void) | null>;
}

/** Keep the original Unicode strings above the matrix. The section label already
 * announces them. Pinned labels and playback controls have no selection window. */
export function VfdSelection({ lines, normalized, cells, state, requestDraw }: VfdSelectionProps) {
  const pitch = VFD_CELL_COLUMNS * VFD_DOT_PITCH;
  // Reduced motion has no running marquee ticker. Repaint on native scroll
  // and once the selection is cleared so a manually scrolled row resets.
  useEffect(() => {
    const reset = () => {
      if (state.current.prefersReducedMotion && document.getSelection()?.isCollapsed) requestDraw.current?.();
    };
    document.addEventListener("selectionchange", reset);
    return () => document.removeEventListener("selectionchange", reset);
  }, [state, requestDraw]);
  return (
    <div aria-hidden="true" className="mc-vfd-selection" style={{ letterSpacing: `calc(${pitch}px - 1ch)` }}>
      {normalized.map(({ sections, rowKey, content }, index) => {
        const text = lines[index]?.selectableText;
        if (!text) return null;
        const width = sections ? resolveSectionCells(sections, cells)[0] : cells;
        return (
          <span
            key={`${rowKey}:${text}`}
            data-vfd-row={index}
            ref={(row) => {
              const rows = (state.current.selectionRows ??= new Map());
              if (row) rows.set(index, row);
              else rows.delete(index);
            }}
            onScroll={() => {
              if (state.current.prefersReducedMotion) requestDraw.current?.();
            }}
            dir="auto"
            style={{ gridRow: index + 1, width: width * pitch }}
          >
            {/* Leave room for non-selectable suffixes such as the explicit marker. */}
            <span
              style={{ display: "inline-block", minWidth: stringLength(sections?.[0]?.content ?? content) * pitch }}
            >
              {text}
            </span>
          </span>
        );
      })}
    </div>
  );
}
