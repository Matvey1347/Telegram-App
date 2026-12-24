import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial } from "@finance-web/groshly/data";
import {
  groshlyCategoryInput,
  groshlyLedgerActions,
} from "@finance-web/components/groshly-finance/ledger-actions";

const api = vi.hoisted(() => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: api,
}));

type Snapshot = ReturnType<typeof initial>;
const TestApp = GroshlyApp as ComponentType<{
  initialData: Snapshot;
  previewScreen?: string;
  onSaveCategory?: (input: {
    id?: string;
    values: Record<string, unknown>;
  }) => Promise<Snapshot>;
}>;

function setup() {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const data = initial();
  data.onboarded = true;
  data.lang = "en";
  return data;
}

function openNewCategory(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Create category" }));
  fireEvent.change(screen.getByPlaceholderText("e.g. Travel"), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => vi.unstubAllGlobals());

it("shows an outgoing payment icon for the expense action and opens its form", () => {
  render(<TestApp initialData={setup()} previewScreen="home" />);

  const expense = screen.getByRole("button", { name: "Expense" });
  expect(expense.querySelector(".lucide-arrow-up-right")).toBeInTheDocument();
  fireEvent.click(expense);
  expect(screen.getByText("New expense")).toBeInTheDocument();
});

describe("Groshly category creation", () => {
  it("sends the category to the server and shows the server snapshot", async () => {
    const data = setup();
    const saved = {
      ...data,
      categories: [
        ...data.categories,
        { id: "server-id", name: "Pets", nameEn: "Pets", emoji: "🐶", type: "expense", necessity: "optional" },
      ],
    };
    const onSaveCategory = vi.fn().mockResolvedValue(saved);
    render(<TestApp initialData={data} previewScreen="categories" onSaveCategory={onSaveCategory} />);

    openNewCategory("Pets");

    await waitFor(() => expect(onSaveCategory).toHaveBeenCalledOnce());
    expect(onSaveCategory.mock.calls[0][0].id).toBeUndefined();
    expect(onSaveCategory.mock.calls[0][0].values).toMatchObject({ name: "Pets", type: "expense" });
    await waitFor(() => expect(screen.getByText("Category created")).toBeInTheDocument());
    expect(screen.getByText("Pets")).toBeInTheDocument();
  });

  it("shows the error and does not draw the category when the server fails", async () => {
    const data = setup();
    const onSaveCategory = vi.fn().mockRejectedValue(new Error("HTTP 500"));
    render(<TestApp initialData={data} previewScreen="categories" onSaveCategory={onSaveCategory} />);

    openNewCategory("Pets");

    await waitFor(() => expect(onSaveCategory).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getAllByText("Could not save category. Please try again.").length).toBeGreaterThan(0),
    );
    expect(screen.queryByText("Category created")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.queryByText("Pets")).not.toBeInTheDocument();
  });
});

describe("late category response", () => {
  it("does not close or clear a newer draft the user opened meanwhile", async () => {
    const data = setup();
    let finish!: (value: Snapshot) => void;
    const onSaveCategory = vi.fn(
      () => new Promise<Snapshot>((resolve) => { finish = resolve; }),
    );
    render(<TestApp initialData={data} previewScreen="categories" onSaveCategory={onSaveCategory} />);

    openNewCategory("First");
    await waitFor(() => expect(onSaveCategory).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    fireEvent.click(screen.getByRole("button", { name: "Create category" }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Travel"), { target: { value: "Second" } });

    finish({
      ...data,
      categories: [...data.categories, { id: "s1", name: "First", nameEn: "First", emoji: "✨", type: "expense", necessity: "optional" }] as never,
    });
    await waitFor(() => expect(screen.getByText("Category created")).toBeInTheDocument());
    expect(screen.getByPlaceholderText("e.g. Travel")).toHaveValue("Second");
  });
});

describe("groshlyCategoryInput", () => {
  it("maps form values to the API contract", () => {
    expect(
      groshlyCategoryInput({ name: " Pets ", emoji: "🐶", type: "expense", necessity: "essential", parentId: "p1" }),
    ).toEqual({ name: "Pets", emoji: "🐶", type: "EXPENSE", parentId: "p1", necessity: "REQUIRED" });
  });
  it("drops necessity for income and empty parent", () => {
    expect(groshlyCategoryInput({ name: "Salary", type: "income", necessity: "essential", parentId: "" })).toMatchObject({
      type: "INCOME",
      necessity: "UNSPECIFIED",
      parentId: undefined,
      emoji: null,
    });
  });
});

describe("saveCategory edit payload", () => {
  const queryClient = new QueryClient();
  const groshlyReadKey = ["read"] as const;
  const live = {
    authenticated: true,
    profile: { defaultCurrency: "UAH", classifyExpenses: false, splitExpenses: false, defaultExpenseCategoryId: null, defaultIncomeCategoryId: null, timezone: "UTC", locale: "en", telegramUser: { displayName: "T", username: null, avatarUrl: null } },
    accounts: [],
    categories: [{ id: "c1", name: "Old", type: "EXPENSE", iconPresentation: { type: "unicode", value: "✨" } }],
  };
  queryClient.setQueryData(groshlyReadKey, live);
  api.updateCategory.mockImplementation(async (_b: string, id: string, p: { name: string }) => ({ ...live.categories[0], id, name: p.name }));
  const model = {
    financeData: { data: live },
    queryClient,
    groshlyReadKey,
    historyKey: ["h"],
    transferHistoryKey: ["t"],
    obligationsKey: ["o"],
    obligations: { data: undefined },
    refreshSnapshot: vi.fn(),
  };
  it("keeps the parent and omits unchanged emoji/necessity", async () => {
    const { saveCategory } = groshlyLedgerActions("bot", model as never);
    const values = { name: "Cafe", emoji: "✨", type: "expense", necessity: "optional", parentId: "p1" };
    await saveCategory({ id: "c1", values, previous: { emoji: "✨", necessity: "optional" } });
    const sent = api.updateCategory.mock.calls[0][2];
    expect(sent).toMatchObject({ name: "Cafe", type: "EXPENSE", parentId: "p1" });
    expect(sent).not.toHaveProperty("emoji");
    expect(sent).not.toHaveProperty("necessity");
  });
  it("reconciles reclassified history on a necessity change without failing the save", async () => {
    const { saveCategory } = groshlyLedgerActions("bot", model as never);
    api.updateCategory.mockClear();
    const invalidate = vi
      .spyOn(model.queryClient, "invalidateQueries")
      .mockRejectedValue(new Error("history refresh failed"));
    await expect(
      saveCategory({
        id: "c1",
        values: { name: "Old", emoji: "✨", type: "expense", necessity: "essential" },
        previous: { emoji: "✨", necessity: "optional" },
      }),
    ).resolves.toBeDefined();
    expect(api.updateCategory).toHaveBeenCalledOnce();
    const keys = invalidate.mock.calls.map((call) => (call[0] as { queryKey: readonly unknown[] }).queryKey);
    expect(keys).toContainEqual(["consumer-finance", "bot", "transactions"]);
    expect(keys).toContainEqual(["consumer-finance", "bot", "dashboard"]);
  });
  it("leaves history alone when necessity is unchanged", async () => {
    const { saveCategory } = groshlyLedgerActions("bot", model as never);
    const invalidate = vi.spyOn(model.queryClient, "invalidateQueries").mockResolvedValue(undefined);
    await saveCategory({
      id: "c1",
      values: { name: "Renamed", emoji: "✨", type: "expense", necessity: "optional" },
      previous: { emoji: "✨", necessity: "optional" },
    });
    expect(invalidate).not.toHaveBeenCalled();
  });
  it("sends changed fields and clears the parent with null", async () => {
    api.updateCategory.mockClear();
    const { saveCategory } = groshlyLedgerActions("bot", model as never);
    await saveCategory({
      id: "c1",
      values: { name: "Cafe", emoji: "☕", type: "expense", necessity: "essential" },
      previous: { emoji: "✨", necessity: "optional" },
    });
    expect(api.updateCategory.mock.calls[0][2]).toMatchObject({ emoji: "☕", necessity: "REQUIRED", parentId: null });
  });
});

describe("Groshly category preview without server", () => {
  it("still saves locally when onSaveCategory is absent", () => {
    const data = setup();
    render(<TestApp initialData={data} previewScreen="categories" />);
    openNewCategory("фруктики");
    expect(screen.getByRole("button", { name: /🍎.*фруктики/ })).toBeInTheDocument();
  });
});
