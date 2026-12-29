import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationList } from "./conversation-list";
import type { ConversationSwipeActions } from "./conversation-swipe-row";

const items = [{ id: "a", title: "Anna", unreadCount: 0, lastActivityAt: null, preview: "Hi" }] as never;

function setup(extra: Partial<ConversationSwipeActions> = {}) {
  const actions = { archive: { label: "В архив", onTrigger: vi.fn() }, status: { label: "Статус", onTrigger: vi.fn() }, remove: { label: "Удалить", onTrigger: vi.fn() }, ...extra };
  const onSelect = vi.fn();
  render(<ConversationList items={items} onSelect={onSelect} swipeActions={() => actions} />);
  return { actions, onSelect, row: screen.getByRole("option", { name: /Anna/ }) };
}
const pointer = (type: string, target: Element, x: number, y = 0, pointerType = "touch") =>
  fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerType, isPrimary: true, pointerId: 1 }));
const drag = (row: Element, to: number, pointerType = "touch", dy = 0) => {
  pointer("pointerdown", row, 300, 0, pointerType);
  pointer("pointermove", row, 300 + to / 2, dy / 2, pointerType);
  pointer("pointermove", row, 300 + to, dy, pointerType);
  pointer("pointerup", row, 300 + to, dy, pointerType);
};

afterEach(() => vi.useRealTimers());

describe("swipeable conversation row", () => {
  it("reveals status, archive and delete after a short swipe and runs them from the buttons", () => {
    const { actions, row, onSelect } = setup();
    expect(screen.getByRole("button", { name: "В архив", hidden: true })).toHaveAttribute("tabindex", "-1");
    drag(row, -130);
    for (const name of ["В архив", "Статус", "Удалить"]) expect(screen.getByRole("button", { name })).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    expect(actions.remove.onTrigger).toHaveBeenCalledTimes(1);
    expect(actions.archive.onTrigger).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("captures a left-button mouse drag from its starting element and prevents native drag", () => {
    const { row } = setup();
    const capture = vi.fn();
    Object.defineProperty(row, "setPointerCapture", { value: capture });
    pointer("pointerdown", row, 300, 0, "mouse");
    expect(capture).toHaveBeenCalledWith(1);
    expect(fireEvent.dragStart(row)).toBe(false);
    pointer("pointermove", row, 170, 0, "mouse");
    pointer("pointerup", row, 170, 0, "mouse");
    expect(screen.getByRole("button", { name: "В архив" })).toBeVisible();
  });

  it("releases the mouse when vertical movement wins", () => {
    const { row } = setup();
    const release = vi.fn();
    Object.defineProperties(row, {
      setPointerCapture: { value: vi.fn() },
      hasPointerCapture: { value: () => true },
      releasePointerCapture: { value: release },
    });
    pointer("pointerdown", row, 300, 0, "mouse");
    pointer("pointermove", row, 290, 80, "mouse");
    expect(release).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("button", { name: "В архив" })).not.toBeInTheDocument();
  });

  it("allows vertical scrolling and pinch zoom from the row content", () => {
    const { row } = setup();
    expect(row.parentElement?.style.touchAction).toBe("pan-y pinch-zoom");
  });

  it.each(["{Enter}", " "])("returns focus to the list after activating a swipe action with %j", async (key) => {
    const { actions, row, onSelect } = setup();
    drag(row, -130);
    const archive = screen.getByRole("button", { name: "В архив" });
    archive.focus();
    await userEvent.keyboard(key);
    expect(actions.archive.onTrigger).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "В архив" })).not.toBeInTheDocument();
  });

  it.each(["action", "listbox"])("closes the swipe row on Escape from the %s", (source) => {
    const { actions, row, onSelect } = setup();
    drag(row, -130);
    const listbox = screen.getByRole("listbox");
    const archive = screen.getByRole("button", { name: "В архив" });
    const target = source === "action" ? archive : listbox;
    target.focus();
    expect(fireEvent.keyDown(target, { key: "Escape" })).toBe(false);
    expect(listbox).toHaveFocus();
    expect(screen.queryByRole("button", { name: "В архив" })).not.toBeInTheDocument();
    expect(actions.archive.onTrigger).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("archives straight away after a long swipe, also with a mouse", () => {
    const { actions, row } = setup();
    drag(row, -300, "mouse");
    expect(actions.archive.onTrigger).toHaveBeenCalledTimes(1);
    expect(actions.status.onTrigger).not.toHaveBeenCalled();
    expect(actions.remove.onTrigger).not.toHaveBeenCalled();
  });

  it("does nothing for a tiny drag, a vertical scroll or a cancelled gesture", () => {
    const { actions, row } = setup();
    drag(row, -30);
    drag(row, -10, "touch", 80);
    pointer("pointerdown", row, 300);
    pointer("pointermove", row, 200);
    pointer("pointermove", row, 100);
    pointer("pointercancel", row, 100);
    expect(screen.getByRole("button", { name: "В архив", hidden: true })).toHaveAttribute("tabindex", "-1");
    expect(actions.archive.onTrigger).not.toHaveBeenCalled();
  });

  it("closes an open row on tap instead of selecting it, and does not select after a swipe", async () => {
    const { row, onSelect } = setup();
    drag(row, -130);
    fireEvent.click(row); // the click that ends the drag
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "В архив", hidden: true })).toHaveAttribute("tabindex", "-1");
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith("a");
  });

  it("hides actions the member may not use and restores from archive", () => {
    setup({ status: undefined, remove: undefined, archive: { label: "Вернуть из архива", restore: true, onTrigger: vi.fn() } });
    expect(screen.queryByRole("button", { name: "Статус", hidden: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Вернуть из архива", hidden: true })).toBeInTheDocument();
  });

  it("brings the row back if the long-swipe archive is refused", () => {
    vi.useFakeTimers();
    const { row } = setup();
    drag(row, -300);
    act(() => { vi.advanceTimersByTime(400); });
    expect(screen.getByRole("button", { name: "В архив", hidden: true })).toHaveAttribute("tabindex", "-1");
  });
});
