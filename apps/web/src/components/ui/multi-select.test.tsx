import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MultiSelect } from "@/components/ui/multi-select";

const options = [
  { value: "a", label: "First promo", icon: <span>icon</span> },
  { value: "b", label: "Second promo", icon: <span>icon</span> },
];

describe("MultiSelect trigger", () => {
  it("keeps selected chips inside the same 36px field as single selects", () => {
    render(
      <MultiSelect
        value={["a"]}
        onChange={vi.fn()}
        options={options}
        placeholder="Select promos"
      />,
    );

    const trigger = screen.getByRole("button", { name: /First promo/ });
    // A selected chip with an icon is taller than the vertical padding of py-2
    // allows, which made the field grow beyond the other form fields.
    expect(trigger).toHaveClass("min-h-9", "py-1");
    expect(trigger).not.toHaveClass("py-2");
  });
});
