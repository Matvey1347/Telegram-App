import { act, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useChatViewport } from "./chat-viewport";

afterEach(() => vi.unstubAllGlobals());

it("updates the chat edge and safe area as the visual viewport opens and closes", () => {
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ bottom: 844 } as DOMRect);
  function Chat() {
    const main = useRef<HTMLElement>(null);
    const [keyboard, setKeyboard] = useState(false);
    useChatViewport(main, "ai", setKeyboard);
    return <div data-testid="shell"><main ref={main}><textarea aria-label="Message" />{String(keyboard)}</main></div>;
  }
  const view = render(<Chat />);
  const shell = screen.getByTestId("shell");
  act(() => { screen.getByLabelText("Message").focus(); });
  viewport.height = 500;
  act(() => { viewport.dispatchEvent(new Event("resize")); });
  expect(shell.style.getPropertyValue("--chat-viewport-bottom")).toBe("344px");
  expect(shell.style.getPropertyValue("--chat-safe-bottom")).toBe("0px");
  viewport.height = 844;
  act(() => { viewport.dispatchEvent(new Event("resize")); });
  expect(shell.style.getPropertyValue("--chat-viewport-bottom")).toBe("0px");
  expect(shell.style.getPropertyValue("--chat-safe-bottom")).toContain("safe-area-inset-bottom");
  viewport.height = 800;
  act(() => { viewport.dispatchEvent(new Event("resize")); });
  expect(shell.style.getPropertyValue("--chat-safe-bottom")).toBe("0px");
  view.unmount();
  vi.restoreAllMocks();
});
