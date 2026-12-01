import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChristmasPillDecoration } from "./ChristmasPillDecoration";

/** The class that fades a decoration layer out, from `christmas.css`. */
const HIDDEN_CLASS = "mc-xmas-hidden";

/**
 * Renders the decoration and returns its layers.
 *
 * @param hidden - Whether the decoration is faded out.
 * @returns The three SVG layers.
 */
function renderLayers(hidden: boolean): SVGSVGElement[] {
  const { container } = render(<ChristmasPillDecoration litCandles={1} hidden={hidden} />);
  return [...container.querySelectorAll("svg")];
}

describe("ChristmasPillDecoration", () => {
  it("draws three layers that ignore the pointer and assistive technology", () => {
    const layers = renderLayers(false);
    expect(layers).toHaveLength(3);
    for (const layer of layers) {
      expect(layer.getAttribute("aria-hidden")).toBe("true");
      expect(layer.classList.contains("pointer-events-none")).toBe(true);
    }
  });

  it("fades every layer out on the compact pill", () => {
    for (const layer of renderLayers(true)) expect(layer.classList.contains(HIDDEN_CLASS)).toBe(true);
  });

  it("shows every layer on the full pill", () => {
    for (const layer of renderLayers(false)) expect(layer.classList.contains(HIDDEN_CLASS)).toBe(false);
  });
});
