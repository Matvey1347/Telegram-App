import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AiFilters } from "./ai-filters";

describe("AI usage filters", () => {
  it("are collapsed by default and expand on demand", () => {
    render(<AiFilters filter={{}} onChange={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: /Filters/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Apply filters" })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Apply filters" })).toBeVisible();
  });

  it("counts the applied filters on the collapsed header", () => {
    render(
      <AiFilters
        filter={{ provider: "openai", status: "FAILED", model: "" }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("2")).toBeInTheDocument();
  });

  it("applies the draft from inside the panel", () => {
    const onChange = vi.fn();
    render(<AiFilters filter={{}} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    fireEvent.change(screen.getByLabelText("Model filter"), {
      target: { value: "gpt-x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(onChange).toHaveBeenCalledWith({ model: "gpt-x" });
  });
});
