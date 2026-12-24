import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial } from "@finance-web/groshly/data";

type Draft = { categoryId?: string | null; extraCategoryIds?: string[] };
const App = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  onSaveLedgerEntry?: (input: { draft: Draft }) => Promise<ReturnType<typeof initial>>;
}>;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
});

function setup() {
  const data = initial();
  data.onboarded = true;
  data.lang = "en";
  return data;
}
const open = (kind: RegExp) => {
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  fireEvent.click(screen.getByRole("button", { name: kind }));
};
const trigger = () => screen.getByRole("button", { name: /Choose categories|Choose category/ });
const options = () => screen.getAllByRole("option");

describe("Groshly expense category multiselect", () => {
  it("selects several categories, can deselect, and saves primary + extras", async () => {
    const data = setup();
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    open(/Add expense/);
    fireEvent.click(trigger());
    const list = options();
    expect(list.length).toBeGreaterThan(2);
    const selectedAtStart = list.filter((o) => o.getAttribute("aria-selected") === "true");
    for (const o of selectedAtStart) fireEvent.click(o); // clear
    expect(options().every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
    fireEvent.click(options()[0]);
    fireEvent.click(options()[1]);
    fireEvent.click(options()[2]);
    fireEvent.click(options()[1]); // deselect middle
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByRole("textbox", { name: /AMOUNT/ }), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /Create transaction/ }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const { draft } = save.mock.calls[0][0];
    expect(draft.categoryId).toBeTruthy();
    expect(draft.extraCategoryIds).toHaveLength(1);
  });

  it("lets a user remove an archived category from a saved expense", async () => {
    const data = setup();
    data.categories = data.categories.map((category) =>
      category.id === "c2" ? { ...category, name: "Archived category", nameEn: "Archived category", archivedAt: "2026-01-01" } : category,
    );
    const expense = {
      ...data.transactions[0],
      title: "Saved split expense",
      splits: [{ categoryId: "c4" }, { categoryId: "c2" }],
    };
    data.transactions = [expense];
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByText("Saved split expense"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(trigger());
    const archived = screen.getByRole("option", { name: /Archived category/ });
    expect(archived).toHaveAttribute("aria-selected", "true");
    fireEvent.click(archived);
    expect(screen.queryByRole("option", { name: /Archived category/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].draft.extraCategoryIds).toEqual([]);
  });

  it("filters categories without losing the existing selection", () => {
    render(<App initialData={setup()} />);
    open(/Add expense/);
    fireEvent.click(trigger());
    const selected = options().find((option) => option.getAttribute("aria-selected") === "true")!;
    const selectedName = selected.textContent!;
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: "no such category" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: "" } });
    expect(options().find((option) => option.textContent === selectedName)).toHaveAttribute("aria-selected", "true");
  });

  it("keeps a single category for shared expenses", () => {
    const data = setup();
    data.splitExpenses = true;
    render(<App initialData={data} />);
    open(/Add expense/);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Choose category" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("keeps a single-select category picker for income", () => {
    render(<App initialData={setup()} />);
    open(/Add income/);
    fireEvent.click(screen.getByRole("button", { name: "Choose category" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});
