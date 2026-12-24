import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DateInput, DateRangeInput } from "./date-inputs";

describe("date picker month arrows", () => {
  it.each([
    ["single date", <DateInput key="date" value="2026-08-10" onChange={vi.fn()} />],
    [
      "date range",
      <DateRangeInput key="range" from="2026-08-10" to="2026-08-12" onChange={vi.fn()} />,
    ],
  ])("are named in the %s picker", (_name, picker) => {
    render(picker);
    fireEvent.click(screen.getByRole("button"));

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("September 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByText("August 2026")).toBeInTheDocument();
  });
});
