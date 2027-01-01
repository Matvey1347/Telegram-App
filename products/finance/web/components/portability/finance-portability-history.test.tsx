import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FinancePortabilityHistory } from "@consumer-finance/web/components/portability/finance-portability-history";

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

/** WCAG contrast on the white Groshly card for a `text-[#rrggbb]` element. */
function contrastOnWhite(element: HTMLElement) {
  const hex = /(?:^|\s)text-\[#([0-9a-f]{6})\]/u.exec(element.className)?.[1];
  if (!hex) return 0;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

describe("FinancePortabilityHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps its notes readable on the white card", async () => {
    api.portabilityHistory.mockResolvedValue({ items: [] });
    renderHistory();
    expect(contrastOnWhite(await screen.findByText("No imports or exports yet."))).toBeGreaterThanOrEqual(4.5);
  });

  it("explains a failed load in a readable colour", async () => {
    api.portabilityHistory.mockRejectedValue(new Error("offline"));
    renderHistory();
    const note = (await screen.findByRole("alert")).querySelector("p")!;
    expect(contrastOnWhite(note)).toBeGreaterThanOrEqual(4.5);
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
