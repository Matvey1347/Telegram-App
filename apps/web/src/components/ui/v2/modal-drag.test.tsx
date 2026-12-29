import "./dialog-test";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Modal } from "./modal";

function gesture(handle: HTMLElement) {
  handle.setPointerCapture = vi.fn();
  return (type: string, y: number) => {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, { pointerId: 1, isPrimary: true, button: 0, clientY: y });
    fireEvent(handle, event);
  };
}

it("lets a mobile sheet follow its handle and dismisses through onClose", () => {
  const onClose = vi.fn();
  render(<Modal open title="Sheet" onClose={onClose}>Content</Modal>);
  const sheet = screen.getByRole("heading", { name: "Sheet" }).closest("section")!;
  const handle = sheet.querySelector<HTMLElement>(".nx-menu-grab")!;
  expect(handle).not.toBeNull();
  const pointer = gesture(handle);
  pointer("pointerdown", 10);
  pointer("pointermove", 130);
  expect(sheet.style.translate).toBe("0 120px");
  pointer("pointerup", 130);
  expect(onClose).toHaveBeenCalledOnce();
});

it("returns a short or cancelled gesture without dismissing the sheet", () => {
  const onClose = vi.fn();
  render(<Modal open title="Sheet" onClose={onClose}>Content</Modal>);
  const sheet = screen.getByRole("heading", { name: "Sheet" }).closest("section")!;
  const pointer = gesture(sheet.querySelector<HTMLElement>(".nx-menu-grab")!);
  pointer("pointerdown", 0);
  pointer("pointermove", 20);
  pointer("pointerup", 20);
  expect(onClose).not.toHaveBeenCalled();
  expect(sheet.style.translate).toBe("");
  pointer("pointerdown", 0);
  pointer("pointermove", 150);
  pointer("pointercancel", 150);
  expect(onClose).not.toHaveBeenCalled();
  expect(sheet.style.translate).toBe("");
});

it("dismisses a short fast swipe and lets the owner keep the sheet open", () => {
  const onClose = vi.fn();
  render(<Modal open title="Sheet" onClose={onClose}>Unsaved draft</Modal>);
  const sheet = screen.getByRole("heading", { name: "Sheet" }).closest("section")!;
  const pointer = gesture(sheet.querySelector<HTMLElement>(".nx-menu-grab")!);
  pointer("pointerdown", 0);
  pointer("pointermove", 50);
  pointer("pointerup", 50);
  expect(onClose).toHaveBeenCalledOnce();
  expect(sheet.style.translate).toBe("");
  expect(screen.getByText("Unsaved draft")).toBeVisible();
});
