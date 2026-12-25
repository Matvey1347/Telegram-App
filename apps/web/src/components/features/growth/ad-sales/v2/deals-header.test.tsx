import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DealsHeader } from "./deals-header";

it("keeps the small add button in the row of the title", () => {
  const onCreate = vi.fn();
  render(<DealsHeader onCreate={onCreate} />);
  const button = screen.getByRole("button", { name: "Sold an ad" });
  const heading = screen.getByRole("heading", { level: 1, name: "Deals" });
  expect(button.parentElement).toBe(heading.parentElement);
  // A column would drop the button under the title on a phone.
  expect(button.parentElement).toHaveClass("flex", "flex-wrap");
  expect(button.parentElement).not.toHaveClass("flex-col");
  expect(button).toHaveClass("nx-add");
  fireEvent.click(button);
  expect(onCreate).toHaveBeenCalled();
});
