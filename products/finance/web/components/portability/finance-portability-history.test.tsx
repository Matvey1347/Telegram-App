import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FinancePortabilityHistory } from "@consumer-finance/web/components/portability/finance-portability-history";

const pause = vi.hoisted(() => ({ FINANCE_REPLACEMENT_PAUSED: false }));
vi.mock("@consumer-finance/web/components/portability/finance-replacement-pause", () => pause);
const api = vi.hoisted(() => ({
  portabilityHistory: vi.fn(),
  rollbackImport: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: api,
}));

function renderHistory() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <FinancePortabilityHistory botId="bot-1" locale="en" />
      </QueryClientProvider>,
    ),
  };
}

describe("FinancePortabilityHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pause.FINANCE_REPLACEMENT_PAUSED = false;
  });

  it("explains the pause and does not start a rollback", async () => {
    pause.FINANCE_REPLACEMENT_PAUSED = true;
    api.portabilityHistory.mockResolvedValue({
      items: [
        {
          id: "import-1",
          operation: "IMPORT",
          mode: "ADD",
          sourceFileName: "backup.json",
          recordCount: 5,
          counts: { transactions: 5 },
          createdAt: "2026-09-14T12:00:00.000Z",
          canRollback: true,
          rolledBackAt: null,
          rollbackOfId: null,
        },
      ],
    });
    renderHistory();

    const action = await screen.findByRole("button", {
      name: "Roll back import",
    });
    expect(action).toBeDisabled();
    fireEvent.click(action);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(/temporarily off/)).toBeVisible();
  });

  it("shows both import and export history and rolls an import back after confirmation", async () => {
    api.portabilityHistory.mockResolvedValue({
      items: [
        {
          id: "export-1",
          operation: "EXPORT",
          mode: null,
          sourceFileName: null,
          recordCount: 8,
          counts: { transactions: 8 },
          createdAt: "2026-09-14T13:00:00.000Z",
          canRollback: false,
          rolledBackAt: null,
          rollbackOfId: null,
        },
        {
          id: "import-1",
          operation: "IMPORT",
          mode: "REPLACE",
          sourceFileName: "backup.json",
          recordCount: 5,
          counts: { transactions: 5 },
          createdAt: "2026-09-14T12:00:00.000Z",
          canRollback: true,
          rolledBackAt: null,
          rollbackOfId: null,
        },
      ],
    });
    api.rollbackImport.mockResolvedValue({
      importId: "rollback-1",
      restoredFromImportId: "import-1",
      duplicate: false,
      imported: 1,
      counts: {},
      warnings: [],
    });
    const { client } = renderHistory();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    expect(await screen.findByText("Export")).toBeInTheDocument();
    expect(screen.getByText(/8 records/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Import · Replace all · backup.json/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Roll back import" }));
    const confirmation = () => within(screen.getByRole("dialog", { name: "Confirm action" }));
    expect(confirmation().getByText("ROLLBACK")).toBeVisible();
    fireEvent.click(confirmation().getByRole("button", { name: "Cancel" }));
    expect(api.rollbackImport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Roll back import" }));
    fireEvent.click(confirmation().getByRole("button", { name: "Roll back import" }));

    await waitFor(() =>
      expect(api.rollbackImport).toHaveBeenCalledWith("bot-1", "import-1"),
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["consumer-finance", "bot-1"],
    });
    expect(
      await screen.findByText("Finance data was restored."),
    ).toBeInTheDocument();
  });

  it("offers retry after a history load failure", async () => {
    api.portabilityHistory
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: [] });
    renderHistory();

    expect(
      await screen.findByText("Could not load history."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("No imports or exports yet."),
    ).toBeInTheDocument();
  });

  it("explains category preference conflicts when rollback fails", async () => {
    api.portabilityHistory.mockResolvedValue({ items: [{
      id: "import-1", operation: "IMPORT", mode: "REPLACE", sourceFileName: null,
      recordCount: 1, counts: {}, createdAt: "2026-09-14T12:00:00.000Z",
      canRollback: true, rolledBackAt: null, rollbackOfId: null,
    }] });
    api.rollbackImport.mockRejectedValue({ response: { data: { code: "FINANCE_IMPORT_CATEGORY_PREFERENCES_UNMATCHED" } } });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Roll back import" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirm action" })).getByRole("button", { name: "Roll back import" }));
    expect(await screen.findByText(/unambiguous match for default categories and merchant mappings/i)).toBeVisible();
  });
});
