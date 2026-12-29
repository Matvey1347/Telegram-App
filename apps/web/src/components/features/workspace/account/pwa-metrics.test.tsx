import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PwaMetrics } from "./pwa-metrics";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("shows the display measurements in an installed app", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { height: 760 }));
  vi.stubGlobal("screen", { height: 844 });
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "47px", paddingBottom: "34px" } as CSSStyleDeclaration);
  render(<PwaMetrics />);
  expect(screen.getByText(/innerHeight=800.*visualViewport=760.*screen=844.*safe=47px\/34px.*standalone=true/)).toBeInTheDocument();
});

it("does not show diagnostics in a browser tab", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { container } = render(<PwaMetrics />);
  expect(container).toBeEmptyDOMElement();
});
