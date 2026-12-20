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
