import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChristmasPillDecoration } from "./ChristmasPillDecoration";
import { ARRIVAL_CLASS } from "./seasonArrival";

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

  it("fades every layer in while the season arrives, but not on the compact pill", () => {
    const arriving = render(<ChristmasPillDecoration litCandles={1} arriving />);
    for (const layer of arriving.container.querySelectorAll("svg")) {
      expect(layer.classList.contains(ARRIVAL_CLASS)).toBe(true);
    }
    arriving.unmount();

    const hidden = render(<ChristmasPillDecoration litCandles={1} arriving hidden />);
    for (const layer of hidden.container.querySelectorAll("svg")) {
      expect(layer.classList.contains(ARRIVAL_CLASS)).toBe(false);
    }
  });

  it("reports the end of the arrival fade, and not the end of an animation inside a layer", () => {
    const onArrived = vi.fn();
    const { container } = render(<ChristmasPillDecoration litCandles={1} arriving onArrived={onArrived} />);
    const [candlelight] = container.querySelectorAll("svg");

    candlelight.firstElementChild?.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(onArrived).not.toHaveBeenCalled();

    candlelight.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(onArrived).toHaveBeenCalledTimes(1);
  });
});
