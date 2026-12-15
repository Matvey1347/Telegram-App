import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumerFinanceInsightsApi } from "@consumer-finance/web/lib/api/consumer-finance-insights-api";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { GroshlyFinanceApp } from "@finance-web/components/groshly-finance-app";

vi.mock("@consumer-finance/web/components/hooks/use-finance-bot-branding", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useFinanceBotBranding: () => ({ logoUrl: "/l.png", faviconUrl: "/f.png", faviconLightUrl: "/f.png" }),
}));

const profile = {
  id: "profile-1",
  defaultCurrency: "UAH",
  classifyExpenses: false,
  splitExpenses: false,
  defaultExpenseCategoryId: null,
  defaultIncomeCategoryId: null,
  timezone: "Europe/Kyiv",
  locale: "en" as const,
  telegramUser: { displayName: "Test", username: null, avatarUrl: null },
};
const account = {
  id: "account-1",
  name: "Card",
  iconPresentation: { type: "unicode", value: "💳" },
  type: "CARD",
  currency: "UAH",
  balance: "100",
};
const startup = (categories: unknown[]) => ({
  authenticated: true,
  profile,
  dashboard: {},
  accounts: [account],
  categories,
});
const serverCategory = {
  id: "server-cat",
  name: "Pets",
  type: "EXPENSE",
  parentId: null,
  iconPresentation: { type: "unicode", value: "🏷️" },
  necessity: "UNSPECIFIED",
  archivedAt: null,
};

function mountApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GroshlyFinanceApp botId="bot" bootstrap={{ status: "browser" } as never} />
    </QueryClientProvider>,
  );
}
async function createCategory(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Create category" }));
  fireEvent.change(screen.getByPlaceholderText("e.g. Travel"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

let startupMock: { mockResolvedValue: (v: never) => unknown; mockResolvedValueOnce: (v: never) => { mockResolvedValue: (v: never) => unknown; mockRejectedValue: (e: Error) => unknown } } & ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.history.replaceState(null, "", "/app/categories");
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  startupMock = vi.spyOn(consumerFinanceInsightsApi, "startup").mockResolvedValue(startup([]) as never) as never;
  vi.spyOn(consumerFinanceLedgerApi, "transactions").mockResolvedValue({ items: [], nextCursor: null } as never);
  vi.spyOn(consumerFinanceLedgerApi, "transfers").mockResolvedValue({ items: [], nextCursor: null } as never);
  vi.spyOn(consumerFinanceObligationsApi, "debts").mockResolvedValue({ items: [], nextCursor: null } as never);
  vi.spyOn(consumerFinanceObligationsApi, "regularPayments").mockResolvedValue({ items: [], nextCursor: null } as never);
  vi.spyOn(consumerFinanceInvestmentsApi, "list").mockResolvedValue({ items: [], nextCursor: null } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Groshly category: form → POST → cache", () => {
  it("posts the category through the real app wiring and shows the server result", async () => {
    const create = vi.spyOn(consumerFinanceLedgerApi, "createCategory").mockResolvedValue(serverCategory as never);
    startupMock.mockResolvedValueOnce(startup([]) as never).mockResolvedValue(startup([serverCategory]) as never);
    mountApp();
    await createCategory("Pets");
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith("bot", expect.objectContaining({ name: "Pets", type: "EXPENSE" }));
    expect(await screen.findByText("Pets")).toBeInTheDocument();
  });

  it.each([
    ["фруктики", false],
    ["owoce", false],
    ["owoce", true],
  ])("saves the emoji for %s (manual override: %s)", async (title, manual) => {
    const expected = manual ? "🚀" : "🍎";
    const create = vi.spyOn(consumerFinanceLedgerApi, "createCategory").mockResolvedValue({
      ...serverCategory,
      name: title,
      iconPresentation: { type: "unicode", value: expected },
    } as never);
    mountApp();
    fireEvent.click(await screen.findByRole("button", { name: "Create category" }));
    const name = screen.getByRole("textbox", { name: "Category name *" });
    const picker = screen.getByRole("button", { name: "Choose emoji" });
    expect(picker).toHaveTextContent("✨");
    if (manual) {
      fireEvent.click(picker);
      fireEvent.click(await screen.findByRole("button", { name: "Travel" }));
      fireEvent.click(screen.getByRole("button", { name: /rocket 🚀/i }));
    }
    fireEvent.change(name, { target: { value: title } });
    expect(picker).toHaveTextContent(expected);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(create).toHaveBeenCalledWith(
      "bot", expect.objectContaining({ name: title, emoji: expected }),
    ));
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("keeps the saved category and reports no write error even if a later startup read would fail", async () => {
    const create = vi.spyOn(consumerFinanceLedgerApi, "createCategory").mockResolvedValue(serverCategory as never);
    startupMock.mockResolvedValueOnce(startup([]) as never).mockRejectedValue(new Error("network"));
    mountApp();
    await createCategory("Pets");
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(await screen.findByText("Pets")).toBeInTheDocument();
    expect(screen.queryByText("Could not save category. Please try again.")).not.toBeInTheDocument();
    expect(create).toHaveBeenCalledOnce();
    expect(startupMock).toHaveBeenCalledOnce();
  });

  it("shows the error and draws nothing when the POST itself fails", async () => {
    const create = vi.spyOn(consumerFinanceLedgerApi, "createCategory").mockRejectedValue(new Error("500"));
    mountApp();
    await createCategory("Pets");
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect((await screen.findAllByText("Could not save category. Please try again.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Category created")).not.toBeInTheDocument();
  });
});
