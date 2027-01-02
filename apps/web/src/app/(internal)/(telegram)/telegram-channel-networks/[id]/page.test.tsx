import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  telegramChannelNetworksApi,
  telegramChannelsApi,
} from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import TelegramChannelNetworkDetailPage from "./page";

const { financeDisplay } = vi.hoisted(() => ({ financeDisplay: { currency: undefined as string | undefined } }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => financeDisplay.currency, useFinanceDisplay: () => ({ rates: [] }) }));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "network-1" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock(
  "@/components/features/telegram/telegram/telegram-network-form-modal",
  () => ({
    TelegramNetworkFormModal: ({
      onSubmit,
    }: {
      onSubmit: (payload: {
        name: string;
        telegramChannelIds: string[];
      }) => void;
    }) => (
      <div data-testid="network-form-modal">
        <button
          onClick={() => onSubmit({ name: "Updated", telegramChannelIds: [] })}
        >
          Save network
        </button>
      </div>
    ),
  }),
);

describe("Telegram network detail loading", () => {
  beforeEach(() => {
    financeDisplay.currency = undefined;
    vi.restoreAllMocks();
    vi.spyOn(telegramChannelNetworksApi, "get").mockResolvedValue({
      id: "network-1",
      name: "Network",
      isSystem: false,
      summary: null,
      channelSummaries: [],
    } as never);
    vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  });

  it("refetches network details for the selected header currency", async () => {
    financeDisplay.currency = "UAH";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = () => <QueryClientProvider client={client}><TelegramChannelNetworkDetailPage /></QueryClientProvider>;
    const view = render(page());
    await waitFor(() => expect(telegramChannelNetworksApi.get).toHaveBeenCalledWith("network-1", "UAH"));

    financeDisplay.currency = "USD";
    view.rerender(page());
    await waitFor(() => expect(telegramChannelNetworksApi.get).toHaveBeenCalledWith("network-1", "USD"));
    client.clear();
  });

  it("loads the channel catalog on edit and reconciles the returned detail", async () => {
    const updated = {
      id: "network-1",
      name: "Updated",
      isSystem: false,
      summary: null,
      channelSummaries: [],
    };
    vi.spyOn(telegramChannelNetworksApi, "update").mockImplementation(
      async () => {
        vi.mocked(telegramChannelNetworksApi.get).mockResolvedValue(
          updated as never,
        );
        return updated as never;
      },
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TelegramChannelNetworkDetailPage />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "Edit" });
    expect(telegramChannelsApi.select).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() =>
      expect(telegramChannelsApi.select).toHaveBeenCalledTimes(1),
    );
    expect(await screen.findByTestId("network-form-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save network" }));
    await waitFor(() =>
      expect(client.getQueryData(networkKeys.detail("network-1"))).toEqual(
        updated,
      ),
    );
    // The members decide the figures, so the saved network is read once more.
    await waitFor(() =>
      expect(telegramChannelNetworksApi.get).toHaveBeenCalledTimes(2),
    );
    expect(client.getQueryData(networkKeys.detail("network-1"))).toEqual(updated);
    client.clear();
  });
});
