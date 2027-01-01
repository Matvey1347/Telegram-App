import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelNetworksApi } from "@/lib/api";
import { TelegramNetworkDetailWorkspace } from "./telegram-network-detail-workspace";

const auth = vi.hoisted(() => ({ keys: ["channels.editAny", "channels.deleteAny"] }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: false, permissionKeys: auth.keys } } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "USD", useFinanceDisplay: () => ({ rates: [] }) }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), pushToastMessage: vi.fn() }),
}));
vi.mock("@/components/features/telegram/telegram/telegram-network-economics-panel", () => ({
  TelegramNetworkEconomicsPanel: () => null,
}));
vi.mock("@/components/features/telegram/telegram/telegram-network-detail-presentation", () => ({
  decisionText: () => "", formatNumber: () => "", formatPercent: () => "", kpiBadgeClass: () => "",
  NetworkMetricCard: () => null, TelegramNetworkChannelsTable: () => null,
}));

beforeEach(() => {
  vi.spyOn(telegramChannelNetworksApi, "get").mockResolvedValue({
    id: "n1", name: "ZZ-net", description: null, isSystem: false, summary: null,
  } as never);
});

it("deletes a network only after confirmation", async () => {
  const remove = vi.spyOn(telegramChannelNetworksApi, "remove").mockResolvedValue(undefined as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramNetworkDetailWorkspace id="n1" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  expect(remove).not.toHaveBeenCalled();
  const buttons = await screen.findAllByRole("button", { name: "Delete" });
  fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(remove).toHaveBeenCalledWith("n1"));
});

it("shows a view-only member no edit or delete", async () => {
  auth.keys = ["channels.view"];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramNetworkDetailWorkspace id="n1" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("ZZ-net")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
});
