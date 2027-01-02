import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "./modal";

describe("Modal height contract", () => {
  it("sizes the mobile overlay from the visual viewport and keeps desktop at 80dvh", () => {
    const listeners: Record<string, () => void> = {};
    const viewport = {
      height: 700,
      offsetTop: 0,
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn; },
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    render(<Modal open onClose={vi.fn()} title="Mobile form"><p>Body</p></Modal>);
    const dialog = screen.getByRole("dialog", { name: "Mobile form" });
    const overlay = dialog.parentElement as HTMLElement;
    expect(overlay.style.getPropertyValue("--modal-vh")).toBe("700px");
    expect(overlay).toHaveClass("h-[var(--modal-vh,100dvh)]");
    expect(dialog).toHaveClass("max-h-full", "sm:max-h-[80dvh]");
    expect(overlay.style.getPropertyValue("--modal-top")).toBe("0px");
    viewport.height = 400; // iOS keyboard opened
    act(() => listeners.resize());
    expect(overlay.style.getPropertyValue("--modal-vh")).toBe("400px");
    viewport.offsetTop = 120; // iOS pans the visual viewport
    act(() => listeners.scroll());
    expect(overlay.style.getPropertyValue("--modal-top")).toBe("120px");
    expect(overlay).toHaveClass("top-[var(--modal-top,0px)]");
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
  });

  describe("when iOS scrolls the locked page to a focused field", () => {
    const listeners: Record<string, () => void> = {};
    const viewport = {
      height: 714, offsetTop: 0, scale: 1,
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn; },
      removeEventListener: () => undefined,
    };
    const pageAt = (y: number) => Object.defineProperty(window, "scrollY", { value: y, configurable: true });
    const reveal = vi.fn();
    beforeEach(() => {
      Object.assign(viewport, { height: 714, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: reveal, configurable: true });
      reveal.mockClear();
      vi.spyOn(window, "scrollTo").mockImplementation((_x, y) => { pageAt(Number(y)); });
      pageAt(40);
      render(<Modal open onClose={vi.fn()} title="Form"><input aria-label="Last field" /><button type="button">Pick</button></Modal>);
    });
    afterEach(() => {
      vi.restoreAllMocks();
      pageAt(0);
      Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    });

    it("puts the page back, or the sheet ends above the keyboard, and reveals the field once", () => {
      act(() => screen.getByLabelText("Last field").focus());
      viewport.height = 384;
      pageAt(302);
      act(() => listeners.resize());
      expect(window.scrollY).toBe(40);
      expect(reveal.mock.contexts).toEqual([screen.getByLabelText("Last field")]);
      pageAt(302);
      act(() => { window.dispatchEvent(new Event("scroll")); });
      expect(window.scrollY).toBe(40);
      expect(reveal).toHaveBeenCalledTimes(1);
    });

    it("leaves a page that moves without a focused field, or under a zoom, alone", () => {
      act(() => screen.getByRole("button", { name: "Pick" }).focus());
      pageAt(200);
      act(() => { window.dispatchEvent(new Event("scroll")); });
      act(() => screen.getByLabelText("Last field").focus());
      viewport.scale = 2;
      viewport.height = 357;
      act(() => listeners.resize());
      expect(reveal).not.toHaveBeenCalled();
      pageAt(260);
      act(() => { window.dispatchEvent(new Event("scroll")); });
      expect(window.scrollTo).not.toHaveBeenCalled();
      viewport.scale = 1;
      act(() => { window.dispatchEvent(new Event("scroll")); });
      expect(window.scrollY).toBe(200);
    });

    it("holds the page at one place when a second window opens after it moved", () => {
      viewport.scale = 2;
      pageAt(260);
      render(<Modal open onClose={vi.fn()} title="Second"><input aria-label="Second field" /></Modal>);
      act(() => screen.getByLabelText("Second field").focus());
      viewport.scale = 1;
      act(() => { window.dispatchEvent(new Event("scroll")); });
      act(() => { window.dispatchEvent(new Event("scroll")); });
      expect(window.scrollTo).toHaveBeenCalledTimes(1);
      expect(window.scrollY).toBe(40);
    });
  });

  it("leaves the 100dvh fallback in charge when visualViewport is missing", () => {
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    render(<Modal open onClose={vi.fn()} title="No viewport"><p>Body</p></Modal>);
    const overlay = screen.getByRole("dialog", { name: "No viewport" }).parentElement as HTMLElement;
    expect(overlay.style.getPropertyValue("--modal-vh")).toBe("");
    expect(overlay.style.getPropertyValue("--modal-top")).toBe("");
  });

  it("caps the dialog at 80% of the viewport and scrolls the body inside", () => {
    render(
      <Modal open onClose={vi.fn()} title="Tall form" footer={<button type="button">Save</button>}>
        <div style={{ height: 4000 }}>Long content</div>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Tall form" });
    expect(dialog).toHaveClass("sm:max-h-[80dvh]", "overflow-hidden");
    const body = screen.getByText("Long content").parentElement as HTMLElement;
    expect(body).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
  });

  it("keeps the footer actions outside the scrolling body", () => {
    render(
      <Modal open onClose={vi.fn()} title="Tall form" footer={<button type="button">Save</button>}>
        <p>Body</p>
      </Modal>,
    );
    const save = screen.getByRole("button", { name: "Save" });
    const body = screen.getByText("Body").parentElement as HTMLElement;
    expect(body).not.toContainElement(save);
    expect(save.closest("footer")).toHaveClass("shrink-0");
  });

  it("lets the publication action rows wrap instead of overflowing on narrow screens", () => {
    const text = readFileSync(path.resolve(__dirname, "../features/growth/ad-campaigns/cross-promotion-plan-view.tsx"), "utf8");
    expect(text).not.toMatch(/<div className="flex items-center gap-1">\{publicationActions/);
    expect(text.match(/flex min-w-0 flex-wrap items-center gap-1/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("is the only place that hand-rolls a full-screen modal overlay", () => {
    const root = path.resolve(__dirname, "../..");
    // The notification panel is an anchored popover with a light backdrop, not a task modal.
    const allowed = ["components/ui/modal.tsx", "components/features/operations/notifications/notification-panel.tsx"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) {
          const text = readFileSync(full, "utf8");
          if (/fixed inset-0[^"`]*bg-black\/\d+/.test(text) && /role="dialog"|aria-modal|z-\[?(50|90)\]?/.test(text) && !allowed.some((entry) => full.endsWith(entry))) {
            offenders.push(path.relative(root, full));
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
