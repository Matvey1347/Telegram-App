import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PromoPicker } from "./promo-picker";

const promos = [
  { id: "archived", title: "Archived creative", archivedAt: "2026-10-01" },
  { id: "active", title: "Current creative", status: "draft" as const },
];

describe("PromoPicker", () => {
  it("shows saved promos outside the archive first, including legacy draft-status records", () => {
    const onChange = vi.fn();
    render(
      <PromoPicker
        multiple
        value={[]}
        onChange={onChange}
        promos={promos}
        placeholder="Select promos"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select promos" }));

    const active = screen.getByText("Current creative");
    const archived = screen.getByText("Archived creative");
    expect(
      active.compareDocumentPosition(archived) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Active")).toBeVisible();
    fireEvent.click(archived);
    expect(onChange).toHaveBeenCalledWith(["archived"]);
  });

  it("excludes unselected client promos while retaining legacy selected client promos", () => {
    const all = [
      ...promos,
      { id: "client", title: "Client creative", isClient: true },
    ];
    const { rerender } = render(
      <PromoPicker
        multiple
        value={[]}
        onChange={vi.fn()}
        promos={all}
        placeholder="Select promos"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select promos" }));
    expect(screen.queryByText("Client creative")).not.toBeInTheDocument();
    rerender(
      <PromoPicker
        multiple
        value={["client"]}
        onChange={vi.fn()}
        promos={all}
        placeholder="Select promos"
      />,
    );
    expect(screen.getAllByText("Client creative").length).toBeGreaterThan(0);
  });

  it("keeps the selected archived promo visible with the same title", () => {
    render(
      <PromoPicker
        multiple
        value={["archived"]}
        onChange={vi.fn()}
        promos={promos}
        placeholder="Select promos"
      />,
    );
    expect(screen.getByText("Archived creative")).toBeVisible();
    expect(screen.queryByText("Active")).toBeNull();
  });
});
