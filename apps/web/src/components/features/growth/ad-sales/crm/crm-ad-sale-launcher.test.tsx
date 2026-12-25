import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { CrmAdSaleLauncher } from "./crm-ad-sale-launcher";

const checkout = vi.hoisted(() => vi.fn());
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", () => ({
  withQuietApiFeedback: (action: () => Promise<unknown>) => action(),
  apiErrorMessage: () => "Request failed",
  accountsApi: { list: async () => [] },
  authApi: { me: async () => ({ workspace: {} }) },
  telegramChannelNetworksApi: { list: async () => [] },
  telegramSystemBotApi: { connection: async () => ({}) },
  telegramAdSalesApi: { checkoutSaleWorkflow: checkout },
}));
vi.mock("../use-ad-sales-channels", () => ({ useAdSalesChannels: () => ({ channels: [] }) }));
vi.mock("../ad-sales-checkout-dialogs", () => ({
  AdSalesCheckoutDialogs: ({ adSaleModalOpen, submitting, submitAdSale, setAdSaleModalOpen }: {
    adSaleModalOpen: boolean; submitting: boolean;
    submitAdSale: (payload: unknown) => Promise<unknown>;
    setAdSaleModalOpen: (open: boolean) => void;
  }) => {
    const [error, setError] = useState("");
    return adSaleModalOpen ? <div>
      <button disabled={submitting} onClick={() => void submitAdSale({
        advertiserName: "Client", origin: "DIRECT", financeSkipped: false,
        accountId: "account", paymentAmount: 180, paymentCurrency: "UAH",
        paymentPaidAt: "2026-12-17T19:00:00Z", placements: [],
      }).then(() => setAdSaleModalOpen(false)).catch((reason: Error) => setError(reason.message))}>Create sale</button>
      <button onClick={() => void submitAdSale({
        advertiserName: "Client", financeSkipped: true, paymentCurrency: "UAH",
        placements: [{ channelId: "channel-1", scheduledAt: "2026-12-26T18:00:00Z", timezone: "UTC", advertiserLinkId: "link-1" }],
      }).catch(() => {})}>Create sale with a link</button>
      {submitting && <span>Loading</span>}{error && <span>{error}</span>}
    </div> : <span>Closed</span>;
  },
}));

beforeEach(() => { checkout.mockReset(); sessionStorage.clear(); localStorage.removeItem("selected-workspace-id"); });

function renderLauncher() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(client, "invalidateQueries").mockImplementation(() => new Promise(() => {}));
  const onClose = vi.fn();
  const view = render(<QueryClientProvider client={client}><CrmAdSaleLauncher open onClose={onClose} /></QueryClientProvider>);
  return { client, onClose, unmount: view.unmount };
}

it("closes after success without waiting for stalled refreshes", async () => {
  let resolve!: (value: unknown) => void;
  checkout.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { client, onClose } = renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(checkout).toHaveBeenCalledOnce());
  await act(async () => { await client.resetQueries(); });
  await act(async () => { resolve({ sale: { id: "sale-1", placements: [] }, failures: [] }); });
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "Create sale" })).toBeEnabled());
});

it("shows checkout errors and releases the loader even when refreshes stall", async () => {
  let reject!: (error: Error) => void;
  checkout.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
  renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(checkout).toHaveBeenCalledOnce());
  await act(async () => { reject(new Error("Request timed out")); });
  expect(await screen.findByText("Request timed out")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create sale" })).toBeEnabled();
  expect(screen.queryByText("Loading")).not.toBeInTheDocument();
});

it("reuses the uncertain attempt after remount and clears it on success", async () => {
  checkout.mockRejectedValueOnce(new Error("Request timed out"))
    .mockResolvedValueOnce({ sale: { id: "sale-1", placements: [] }, failures: [] });
  const first = renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await screen.findByText("Request timed out");
  const key = checkout.mock.calls[0][0].payment.idempotencyKey;
  first.unmount();
  const second = renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(second.onClose).toHaveBeenCalledOnce());
  expect(checkout.mock.calls[1][0].payment.idempotencyKey).toBe(key);
  expect(sessionStorage.getItem("telegram-ad-sale:checkout-attempt:default")).toBeNull();
});

it("sends the client's link of every placement with the sale", async () => {
  checkout.mockReturnValue(new Promise(() => {}));
  renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale with a link" }));
  await waitFor(() => expect(checkout).toHaveBeenCalledOnce());
  expect(checkout.mock.calls[0][0].placements[0]).toMatchObject({ advertiserLinkId: "link-1" });
});
