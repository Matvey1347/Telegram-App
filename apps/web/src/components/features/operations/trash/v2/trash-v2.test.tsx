import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { trashApi } from "@/lib/api";
import { TrashPage } from "../trash-page";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/lib/api", () => ({ trashApi: { list: vi.fn(), restore: vi.fn() } }));
const operation = vi.hoisted(() => ({ succeed: vi.fn(), fail: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ startOperation: () => operation }) }));

it("lists deleted records as rows and restores one", async () => {
  vi.mocked(trashApi.list).mockResolvedValue({
    items: [{ id: "a1", kind: "transaction_category", name: "Old category", product: "Internal Finance",
      deletedAt: "2026-11-01T00:00:00.000Z", expiresAt: "2027-01-30T00:00:00.000Z", daysRemaining: 3 }],
    pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
  });
  vi.mocked(trashApi.restore).mockResolvedValue({ count: 1 });
  render(<QueryClientProvider client={new QueryClient()}><TrashPage /></QueryClientProvider>);

  expect(await screen.findByText("Old category")).toBeInTheDocument();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText("3 days left")).toBeInTheDocument();
  expect(screen.getByText(new RegExp(`until ${new Date("2027-01-30T00:00:00.000Z").toLocaleDateString()}`))).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Old category.*Restore/ }));
  await waitFor(() => expect(trashApi.restore).toHaveBeenCalledWith("transaction_category", "a1"));
  await waitFor(() => expect(operation.succeed).toHaveBeenCalled());

  vi.mocked(trashApi.restore).mockRejectedValue(new Error("Name is taken"));
  fireEvent.click(screen.getByRole("button", { name: /Old category.*Restore/ }));
  await waitFor(() => expect(operation.fail).toHaveBeenCalledWith({ title: "Restore failed", message: "Name is taken" }));
  expect(screen.getByText("Old category")).toBeInTheDocument();
});
