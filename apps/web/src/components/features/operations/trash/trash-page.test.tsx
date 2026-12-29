import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trashApi } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { TrashPage } from "./trash-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api", () => ({
  trashApi: { list: vi.fn(), restore: vi.fn() },
}));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => false }));
const operation = vi.hoisted(() => ({ succeed: vi.fn(), fail: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: () => operation }),
}));

const listMock = vi.mocked(trashApi.list);

beforeEach(() => { listMock.mockReset(); vi.mocked(trashApi.restore).mockReset(); operation.succeed.mockReset(); operation.fail.mockReset(); });

describe("TrashPage", () => {
  it.each([
    ["import", Object.assign(new Error("Request failed with status code 409"), { isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } }), "Finance import is in progress. Try again shortly."],
    ["missing", null, "This item is no longer available to restore."],
    ["investment", Object.assign(new Error("Request failed with status code 400"), { isAxiosError: true, response: { status: 400, data: { code: "FINANCE_INVESTMENT_RESTORE_UNAVAILABLE" } } }), "Investment transactions cannot be restored from Trash."],
  ])("reports %s instead of a successful restore", async (_case, error, message) => {
    listMock.mockResolvedValue({ items: [{ id: "item", kind: "finance_bot_account", name: "Card", product: "Finance Bot", deletedAt: "2026-11-01T00:00:00.000Z", expiresAt: "2027-01-30T00:00:00.000Z", daysRemaining: 88 }], pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false } });
    if (error) vi.mocked(trashApi.restore).mockRejectedValue(error);
    else vi.mocked(trashApi.restore).mockResolvedValue({ count: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><TrashPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /restore/i }));
    await waitFor(() => expect(operation.fail).toHaveBeenCalledWith(expect.objectContaining({ message })));
    expect(operation.succeed).not.toHaveBeenCalled();
  });
  it("reuses a recent in-memory page when returning to Trash", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["trash", 1, 25],
      {
        items: [
          {
            id: "item-1",
            kind: "account",
            name: "Archived account",
            product: "Internal Finance",
            deletedAt: "2026-11-01T00:00:00.000Z",
            expiresAt: "2027-01-30T00:00:00.000Z",
            daysRemaining: 88,
          },
        ],
        pagination: {
          page: 1,
          pageSize: 25,
          totalItems: 1,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      },
      { updatedAt: Date.now() - 2 * 60_000 },
    );

    render(
      <QueryClientProvider client={client}>
        <TrashPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Archived account")).toBeInTheDocument();
    expect(listMock).not.toHaveBeenCalled();
  });

  it("speaks the interface language", async () => {
    listMock.mockResolvedValue({ items: [], pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<I18nProvider initialLocale="ru"><QueryClientProvider client={client}><TrashPage /></QueryClientProvider></I18nProvider>);
    expect(await screen.findByText("Корзина пустая")).toBeInTheDocument();
    expect(screen.queryByText(/Trash/)).toBeNull();
  });
});
