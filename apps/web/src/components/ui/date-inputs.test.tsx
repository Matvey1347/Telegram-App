import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DateInput, DateRangeInput } from "./date-inputs";

describe("date picker month arrows", () => {
  it("does not offer clearing a required date", () => {
    render(<DateInput required value="2026-12-01" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
  });
  it("uses the supplied local today for the Today shortcut", () => {
    const change = vi.fn();
    render(<DateInput value="2026-12-01" todayDate="2026-12-22" onChange={change} />);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(change.mock.calls[0][0].target.value).toBe("2026-12-22");
  });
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
