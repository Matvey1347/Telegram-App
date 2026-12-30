import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useInboxViewport } from "./use-inbox-viewport";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function Inbox({ selected }: { selected: boolean }) {
  const ref = useInboxViewport(selected);
  return <div ref={ref} data-testid="inbox"><textarea aria-label="Message" /></div>;
}

it("sizes the mobile dialog to the visual viewport and drops the safe area only while the keyboard is up", () => {
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ bottom: 844, top: 0, height: 0 } as DOMRect);
  const view = render(<Inbox selected />);
  const inbox = screen.getByTestId("inbox");
  expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toContain("safe-area-inset-bottom");
  act(() => { screen.getByLabelText("Message").focus(); });
  viewport.height = 500;
  act(() => { viewport.dispatchEvent(new Event("resize")); });
  expect(inbox.style.getPropertyValue("--inbox-height")).toBe("500px");
  expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toBe("0px");
  viewport.height = 844;
  act(() => { viewport.dispatchEvent(new Event("resize")); });
  expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toContain("safe-area-inset-bottom");
  view.unmount();
  expect(document.body.style.overflow).toBe("");
});

it("leaves room for a section strip lifted above the v2 bottom bar", () => {
  vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 }));
  vi.stubGlobal("innerWidth", 390);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.hasAttribute("data-crm-inbox-navigation") ? 717 : 0, height: this.hasAttribute("data-crm-inbox-navigation") ? 60 : 0 } as DOMRect;
  });
  render(<div><Inbox selected={false} /><nav data-crm-inbox-navigation style={{ bottom: "67px" }} /></div>);
  // The strip is rendered after the inbox, so it is measured on the next viewport event.
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect(screen.getByTestId("inbox").style.getPropertyValue("--inbox-height")).toBe("717px");
});

it("fills the visible viewport when the keyboard covers the bottom navigation", () => {
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.hasAttribute("data-crm-inbox-navigation") ? 743 : 100, height: 101 } as DOMRect;
  });
  render(<div><Inbox selected={false} /><nav data-crm-inbox-navigation /></div>);
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect(screen.getByTestId("inbox").style.getPropertyValue("--inbox-height")).toBe("643px");
  act(() => { screen.getByLabelText("Message").focus(); viewport.height = 500; viewport.dispatchEvent(new Event("resize")); });
  expect(screen.getByTestId("inbox").style.getPropertyValue("--inbox-height")).toBe("400px");
  act(() => { viewport.height = 844; viewport.dispatchEvent(new Event("resize")); });
  expect(screen.getByTestId("inbox").style.getPropertyValue("--inbox-height")).toBe("643px");
});
