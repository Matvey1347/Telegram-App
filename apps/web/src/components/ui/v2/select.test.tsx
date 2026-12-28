import "./dialog-test";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSlidePanel } from "@/components/layout/v2/use-slide-panel";
import { Select } from "./select";

afterEach(() => vi.unstubAllGlobals());

function ChannelSelect() {
  return <Select aria-label="Channel" name="channel" defaultValue="Beta">
    {["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"].map(name =>
      <option key={name}>{name}</option>)}
  </Select>;
}

function CalendarSheet({ onClose }: { onClose: () => void }) {
  const panel = useSlidePanel<HTMLDivElement>(true, onClose);
  return <div ref={panel} tabIndex={-1}><ChannelSelect /></div>;
}

it("opens a searchable mobile sheet without opening the keyboard on tap", () => {
  vi.stubGlobal("innerWidth", 390);
  const closeParent = vi.fn();
  render(<CalendarSheet onClose={closeParent} />);
  const trigger = screen.getByRole("button", { name: "Channel" });
  fireEvent.click(trigger, { detail: 1 });
  const sheet = screen.getByRole("dialog", { name: "Channel" });
  const search = within(sheet).getByRole("textbox");
  expect(search).not.toHaveFocus();
  expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(true);
  expect(within(sheet).getByRole("option", { name: "Beta", selected: true })).toHaveFocus();
  fireEvent.change(search, { target: { value: "zeta" } });
  expect(within(sheet).getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(trigger).toHaveTextContent("Zeta");
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger, { detail: 1 });
  fireEvent.keyDown(screen.getByRole("option", { name: "Zeta" }), { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Channel" })).toBeNull();
  expect(closeParent).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

it("keeps the desktop menu anchored and supports opening with ArrowUp", () => {
  vi.stubGlobal("innerWidth", 1024);
  render(<ChannelSelect />);
  const trigger = screen.getByRole("button", { name: "Channel" });
  fireEvent.keyDown(trigger, { key: "ArrowUp" });
  const sheet = screen.getByRole("dialog", { name: "Channel" });
  expect(sheet.firstElementChild).toHaveStyle({ position: "fixed" });
  expect(screen.getByRole("option", { name: "Zeta" })).toHaveFocus();
});

it("keeps the calendar open when Escape reaches a menu after focus leaves it", () => {
  const closeParent = vi.fn();
  render(<CalendarSheet onClose={closeParent} />);
  const trigger = screen.getByRole("button", { name: "Channel" });
  fireEvent.click(trigger);
  const sheet = screen.getByRole("dialog", { name: "Channel" });
  (document.activeElement as HTMLElement).blur();
  expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
  expect(closeParent).not.toHaveBeenCalled();
  fireEvent(sheet, new Event("cancel", { bubbles: false, cancelable: true }));
  expect(screen.queryByRole("dialog", { name: "Channel" })).toBeNull();
  expect(trigger).toHaveFocus();
});

it("dismisses a downward swipe and restores focus, but keeps the sheet open on cancel", () => {
  vi.stubGlobal("innerWidth", 390);
  render(<ChannelSelect />);
  const trigger = screen.getByRole("button", { name: "Channel" });
  fireEvent.click(trigger, { detail: 1 });
  const sheet = screen.getByRole("dialog", { name: "Channel" });
  const handle = sheet.querySelector(".nx-menu-grab")!;
  Object.defineProperty(handle, "setPointerCapture", { value: vi.fn() });
  const pointer = (type: string, clientY: number) => fireEvent(handle,
    Object.assign(new MouseEvent(type, { bubbles: true, clientY }), { isPrimary: true, pointerId: 1 }));

  pointer("pointerdown", 100);
  pointer("pointermove", 200);
  pointer("pointercancel", 200);
  expect(sheet).toBeInTheDocument();

  pointer("pointerdown", 100);
  pointer("pointerup", 150);
  expect(sheet).toBeInTheDocument();

  pointer("pointerdown", 100);
  pointer("pointerup", 200);
  expect(sheet).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
