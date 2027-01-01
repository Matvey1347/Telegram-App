import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as baseRender, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import type { ConsumerFinanceImportDocumentV2 } from "@telegram-system/shared";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial } from "@finance-web/groshly/data";
import { GroshlyFinanceApp } from "./groshly-finance-app";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const render = (ui: React.ReactElement, options?: Parameters<typeof baseRender>[1]) =>
  baseRender(ui, { wrapper: FinanceFeedbackProvider, ...options });

const api = vi.hoisted(() => ({
  startup: vi.fn(),
  exportData: vi.fn(),
  portabilityHistory: vi.fn(),
  rollbackImport: vi.fn(),
  importData: vi.fn(),
}));

vi.mock("@consumer-finance/web/components/hooks/use-finance-bot-branding", () => ({
  useFinanceBotBranding: () => ({ logoUrl: "", faviconUrl: "" }),
  applyFinanceDocumentMetadata: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-insights-api", () => ({
  consumerFinanceInsightsApi: { startup: api.startup },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: api,
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: {
    transactions: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    transfers: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-obligations-api", () => ({
  consumerFinanceObligationsApi: {
    debts: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    regularPayments: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-investments-api", () => ({
  consumerFinanceInvestmentsApi: {
    list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-portability-api", async (original) => ({
  ...await original<object>(),
  consumerFinancePortabilityApi: { startImport: api.importData, currentImport: vi.fn().mockResolvedValue(null) },
}));

const Preview = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  previewScreen: string;
}>;

describe("Groshly Finance privacy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, "", "/app/privacy");
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  it("uses server-backed export, import and rollback on the authenticated route", async () => {
    api.startup.mockResolvedValue({
      authenticated: true,
      profile: {
        id: "profile-1", locale: "en", defaultCurrency: "USD", timezone: "UTC",
        telegramUser: { displayName: "Finance tester", username: null, avatarUrl: null },
      },
      accounts: [],
      categories: [],
    });
    const backup = {
      format: "telegram-system.consumer-finance",
      version: 2,
      mode: "ADD",
      data: {
        accounts: [{ ref: "cash", name: "Cash", type: "CASH", currency: "USD" }],
        debtSettlementHistory: [],
      },
    } satisfies ConsumerFinanceImportDocumentV2;
    const historyItem = {
      id: "import-1", operation: "IMPORT", mode: "ADD", sourceFileName: "backup.json",
      recordCount: 1, counts: { transactions: 1 }, createdAt: "2026-09-14T12:00:00.000Z",
      canRollback: true, rolledBackAt: null, rollbackOfId: null,
    };
    api.portabilityHistory.mockResolvedValue({ items: [historyItem] });
    api.exportData.mockResolvedValue(backup);
    api.importData.mockResolvedValue({ id: "run-1", state: "SUCCEEDED", mode: "ADD", fileName: "backup.json", result: { importId: "import-2", duplicate: false, imported: 1, counts: {}, warnings: [] } });
    api.rollbackImport.mockResolvedValue({ importId: "rollback-1", restoredFromImportId: "import-1", duplicate: false, imported: 1, counts: {}, warnings: [] });
    const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.fn().mockReturnValue("blob:finance-export");
    const revokeObjectURL = vi.fn();
    const browserUrl = window.URL;
    class TestURL extends browserUrl {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    }
    vi.stubGlobal("URL", TestURL);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <GroshlyFinanceApp botId="finance-bot" bootstrap={{ status: "browser" }} />
    </QueryClientProvider>);

    fireEvent.click(await screen.findByRole("button", { name: "Export data" }));
    await waitFor(() => expect(clickDownload).toHaveBeenCalledOnce());
    expect(api.exportData).toHaveBeenCalledWith("finance-bot");
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(screen.queryByText("Export JSON")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete all data|clear demo data/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import data" }));
    const importer = await screen.findByRole("dialog", { name: "Import Finance data" });
    const file = new File([JSON.stringify(backup)], "backup.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(backup) });
    fireEvent.change(importer.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await within(importer).findByText("backup.json");
    fireEvent.click(within(importer).getByRole("checkbox"));
    fireEvent.click(within(importer).getByRole("button", { name: "Start import" }));
    await waitFor(() => expect(api.importData).toHaveBeenCalledWith({ botId: "finance-bot", file, mode: "ADD" }));
    expect(await screen.findByText(/Imported records: 1/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import Finance data" })).not.toBeInTheDocument());

    fireEvent.click(await screen.findByRole("button", { name: "Roll back import" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Confirm action" }));
    fireEvent.click(confirmation.getByRole("button", { name: "Roll back import" }));
    expect(await screen.findByText("Finance data was restored.")).toBeInTheDocument();
    expect(api.rollbackImport).toHaveBeenCalledWith("finance-bot", "import-1");
    expect(api.portabilityHistory).toHaveBeenCalledWith("finance-bot");
    await waitFor(() => expect(api.startup.mock.calls.length).toBeGreaterThanOrEqual(3));
  });

  it("opens the import window above the shell, in the shell's language", async () => {
    // The shell shows Ukrainian to a profile saved in Russian; privacy must not mix the two.
    api.startup.mockResolvedValue({
      authenticated: true,
      profile: {
        id: "profile-1", locale: "ru", defaultCurrency: "USD", timezone: "UTC",
        telegramUser: { displayName: "Finance tester", username: null, avatarUrl: null },
      },
      accounts: [],
      categories: [],
    });
    api.portabilityHistory.mockResolvedValue({ items: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <GroshlyFinanceApp botId="finance-bot" bootstrap={{ status: "browser" }} />
    </QueryClientProvider>);

    fireEvent.click(await screen.findByRole("button", { name: "Імпортувати дані" }));
    const importer = await screen.findByRole("dialog");
    // The scrolling page is animated, so a window inside it sits under the header and the tab bar.
    expect(importer.closest(".app-main")).toBeNull();
    expect(importer.closest(".app-shell")).not.toBeNull();
    expect(screen.queryByText(/[ыэъё]/iu)).not.toBeInTheDocument();
  });

  it("keeps preview controls local without querying portability history", () => {
    render(<Preview initialData={{ ...initial(), lang: "en" }} previewScreen="privacy" />);

    expect(screen.getByRole("button", { name: "Export JSON" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear demo data" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Export data" })).not.toBeInTheDocument();
    expect(api.portabilityHistory).not.toHaveBeenCalled();
  });
});
