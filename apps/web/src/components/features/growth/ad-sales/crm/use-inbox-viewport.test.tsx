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
