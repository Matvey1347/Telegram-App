import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CrmSharedStatusDialog } from "./crm-shared-status-dialog";

it("offers both scopes and cancellation without choosing automatically", () => {
  const choose = vi.fn();
  const close = vi.fn();
  render(<CrmSharedStatusDialog count={3} person="Example" status="LEADS" pending={false} error={false} onClose={close} onChoose={choose} />);
  expect(screen.getByText(/Example.*Lead deals/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^cancel$/i })).toHaveClass("bg-neutral-700");
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /only this person/i }));
  fireEvent.click(screen.getByRole("button", { name: /all 3/i }));
  fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
  expect(choose.mock.calls).toEqual([["PERSON"], ["ALL"]]);
  expect(close).toHaveBeenCalledTimes(1);
});
