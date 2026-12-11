import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TwoColumnResultGrid } from "@/components/share/TwoColumnResultGrid";
import { COLUMN_SHIFT_W, MEDIA_W, TWO_COLUMN_TOTAL_W } from "@/components/share/twoColumnGeometry";

const columnShift = vi.hoisted(() => ({ animateColumnShift: vi.fn() }));
vi.mock("@/lib/motion/columnShift", () => columnShift);

/** Renders the grid with a media column and, when asked, an artist column. */
function grid(withRight: boolean) {
  return (
    <TwoColumnResultGrid left={<div data-testid="left" />} right={withRight ? <div data-testid="right" /> : null} />
  );
}

beforeEach(() => {
  columnShift.animateColumnShift.mockClear();
});

describe("TwoColumnResultGrid", () => {
  it("holds the media column alone and centered without a right column", () => {
    const { container, queryByTestId } = render(grid(false));
    const element = container.firstElementChild as HTMLElement;

    expect(element.style.width).toBe(`${MEDIA_W}px`);
    expect(element.className).toContain("grid-cols-[512px]");
    expect(queryByTestId("right")).toBeNull();
  });

  it("spans both tracks with a right column", () => {
    const { container } = render(grid(true));
    const element = container.firstElementChild as HTMLElement;

    expect(element.style.width).toBe(`${TWO_COLUMN_TOTAL_W}px`);
    expect(element.className).toContain("grid-cols-[512px_512px]");
  });

  it("plays nothing on the first render", () => {
    render(grid(true));

    expect(columnShift.animateColumnShift).not.toHaveBeenCalled();
  });

  it("glides in from the right and fades the joining column in", () => {
    const { container, rerender, getByTestId } = render(grid(false));
    rerender(grid(true));

    expect(columnShift.animateColumnShift).toHaveBeenCalledTimes(1);
    expect(columnShift.animateColumnShift).toHaveBeenCalledWith(container.firstElementChild, {
      fromX: COLUMN_SHIFT_W,
      entering: getByTestId("right"),
    });
  });

  it("glides in from the left when the right column leaves", () => {
    const { container, rerender } = render(grid(true));
    rerender(grid(false));

    expect(columnShift.animateColumnShift).toHaveBeenCalledWith(container.firstElementChild, {
      fromX: -COLUMN_SHIFT_W,
      entering: null,
    });
  });
});
