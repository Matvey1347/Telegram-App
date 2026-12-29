import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { IconNameField } from "./icon-name-field";

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ className = "", ariaLabel }: { className?: string; ariaLabel?: string }) =>
    <button type="button" aria-label={ariaLabel} className={className} />,
}));

const show = (design: "v2" | "classic") => render(
  <AppearanceProvider initialAppearance={{ design, theme: "light" }}>
    <IconNameField label="Name" error="Too long" picker={{ ariaLabel: "Choose emoji", className: "!h-9", onChange: vi.fn() }}
      input={{ value: "Morning", required: true, onChange: vi.fn() }}
      classic={(picker, input) => <div data-testid="classic">{picker}{input}</div>} />
  </AppearanceProvider>);

it("puts the emoji button before the name in one row and drops the sizes of the classic form", () => {
  show("v2");
  const name = screen.getByRole("textbox", { name: /name/i });
  expect(name).toBeRequired();
  expect(screen.getByText("Too long")).toBeVisible();
  expect(screen.queryByTestId("classic")).toBeNull();
  const icon = screen.getByRole("button", { name: "Choose emoji" });
  expect(icon).not.toHaveClass("!h-9");
  expect(icon.parentElement).toContainElement(name);
  expect(icon.compareDocumentPosition(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it("keeps the layout the form had in the classic design", () => {
  show("classic");
  expect(screen.getByTestId("classic")).toContainElement(screen.getByRole("textbox"));
  expect(screen.getByRole("button", { name: "Choose emoji" })).toHaveClass("!h-9");
});
