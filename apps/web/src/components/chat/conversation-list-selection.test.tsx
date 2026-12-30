import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConversationList } from "./conversation-list";

const items = [
  { id: "a", title: "Alex", unreadCount: 0 },
  { id: "b", title: "Bob", unreadCount: 2 },
];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function touch(target: Element, type: string) {
  fireEvent(target, Object.assign(new Event(type, { bubbles: true }), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 5 }));
}

it("keeps unread counts visible but neutral when a chat is muted", () => {
  render(<ConversationList items={[
    { ...items[0], muted: true, unreadCount: 18 },
    items[1],
  ]} onSelect={vi.fn()} />);
  expect(screen.getByLabelText("18 unread")).toHaveClass("bg-neutral-700", "text-neutral-300");
  expect(screen.getByLabelText("2 unread")).toHaveClass("bg-blue-500");
});

it("renders checkable rows and toggles them instead of opening the chat", () => {
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  render(<ConversationList items={items} onSelect={onSelect}
    selection={{ active: true, selectedIds: new Set(["b"]), onToggle, onLongPress: vi.fn() }} />);
  const rows = screen.getAllByRole("checkbox");
  expect(rows.map((row) => row.getAttribute("aria-checked"))).toEqual(["false", "true"]);
  fireEvent.click(rows[0]);
  expect(onToggle).toHaveBeenCalledWith("a");
  expect(onSelect).not.toHaveBeenCalled();
});

it("starts selection with the pressed chat on a touch long press", () => {
  const onLongPress = vi.fn();
  const onContextMenu = vi.fn();
  render(<ConversationList items={items} onSelect={vi.fn()} onContextMenu={onContextMenu}
    selection={{ active: false, selectedIds: new Set(), onToggle: vi.fn(), onLongPress }} />);
  const row = screen.getAllByRole("option")[1];
  touch(row, "pointerdown");
  act(() => { vi.advanceTimersByTime(500); });
  expect(onLongPress).toHaveBeenCalledWith("b");
  expect(onContextMenu).not.toHaveBeenCalled();
});

it("toggles the focused row with Space while selecting", () => {
  const onToggle = vi.fn();
  render(<ConversationList items={items} onSelect={vi.fn()}
    selection={{ active: true, selectedIds: new Set(), onToggle, onLongPress: vi.fn() }} />);
  fireEvent.keyDown(screen.getByLabelText("Conversation list"), { key: " " });
  expect(onToggle).toHaveBeenCalledWith("a");
});

it("keeps a real keyboard path: one tab stop, arrows move focus to the row, Space toggles it", () => {
  vi.useRealTimers();
  const onToggle = vi.fn();
  render(<ConversationList items={items} onSelect={vi.fn()}
    selection={{ active: true, selectedIds: new Set(["b"]), onToggle, onLongPress: vi.fn() }} />);
  const [first, second] = screen.getAllByRole("checkbox");
  expect(first).toHaveAttribute("tabindex", "0");
  expect(second).toHaveAttribute("tabindex", "-1");
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-checked", "true");
  fireEvent.keyDown(second, { key: " " });
  expect(onToggle).toHaveBeenCalledWith("b");
});

it("ignores a touch that scrolls away and never opens the chat after a long press", () => {
  const onLongPress = vi.fn();
  const onSelect = vi.fn();
  render(<ConversationList items={items} onSelect={onSelect}
    selection={{ active: false, selectedIds: new Set(), onToggle: vi.fn(), onLongPress }} />);
  const row = screen.getAllByRole("option")[0];
  touch(row, "pointerdown");
  fireEvent(row, Object.assign(new Event("pointermove", { bubbles: true }), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 60 }));
  act(() => { vi.advanceTimersByTime(600); });
  expect(onLongPress).not.toHaveBeenCalled();
  touch(row, "pointerdown");
  act(() => { vi.advanceTimersByTime(500); });
  expect(onLongPress).toHaveBeenCalledWith("a");
  fireEvent.click(row);
  expect(onSelect).not.toHaveBeenCalled();
});

it("opens the context menu on a hold, ignores scrolling, and opens a chat on a tap", () => {
  const onSelect = vi.fn();
  const onContextMenu = vi.fn();
  render(<ConversationList items={items} onSelect={onSelect} onContextMenu={onContextMenu}
    selection={{ active: false, selectedIds: new Set(), onToggle: vi.fn() }} />);
  const row = screen.getAllByRole("option")[0];
  touch(row, "pointerdown");
  fireEvent(row, Object.assign(new Event("pointermove", { bubbles: true }), { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 60 }));
  act(() => { vi.advanceTimersByTime(500); });
  expect(onContextMenu).not.toHaveBeenCalled();
  touch(row, "pointerup");
  touch(row, "pointerdown");
  touch(row, "pointerup");
  fireEvent.click(row);
  expect(onSelect).toHaveBeenCalledTimes(1);
  touch(row, "pointerdown");
  act(() => { vi.advanceTimersByTime(500); });
  expect(onContextMenu).toHaveBeenCalledWith("a", { x: 5, y: 5 });
  fireEvent.contextMenu(row);
  touch(row, "pointerup");
  fireEvent.click(row);
  expect(onContextMenu).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledTimes(1);
});
