import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { AdSalePostFailure } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmAdSaleLauncher } from "./crm-ad-sale-launcher";

const { checkout, failed } = vi.hoisted(() => ({ checkout: vi.fn(), failed: vi.fn() }));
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
        paymentPaidAt: "2026-12-17T19:00:00Z", placements: [{ channelId: "city", postPlan: "NONE" }], rejectReplay: true,
      }).then(() => setAdSaleModalOpen(false)).catch((reason: Error) => { failed(reason); setError(reason.message); })}>Create sale</button>
      <button onClick={() => void submitAdSale({
        advertiserName: "Client", financeSkipped: true, paymentCurrency: "UAH",
        placements: [{ channelId: "channel-1", scheduledAt: "2026-12-26T18:00:00Z", timezone: "UTC", advertiserLinkId: "link-1", promoId: "promo-1" }],
      }).catch(() => {})}>Create sale with a link</button>
      {submitting && <span>Loading</span>}{error && <span>{error}</span>}
    </div> : <span>Closed</span>;
  },
}));

beforeEach(() => { checkout.mockReset(); sessionStorage.clear(); localStorage.removeItem("selected-workspace-id"); });

function renderLauncher(locale: "en" | "ru" = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(client, "invalidateQueries").mockImplementation(() => new Promise(() => {}));
  const onClose = vi.fn();
  const view = render(<I18nProvider initialLocale={locale}><QueryClientProvider client={client}><CrmAdSaleLauncher open onClose={onClose} /></QueryClientProvider></I18nProvider>);
  return { client, onClose, unmount: view.unmount };
}

it("closes after success without waiting for stalled refreshes", async () => {
  let resolve!: (value: unknown) => void;
  checkout.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { client, onClose } = renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(checkout).toHaveBeenCalledOnce());
  expect(checkout.mock.calls[0][0].placements).toEqual([expect.objectContaining({ postPlan: "NONE" })]);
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
  expect(checkout.mock.calls[0][0].placements[0]).toMatchObject({ advertiserLinkId: "link-1", promoId: "promo-1" });
});

it.each([
  ["ru", "Сделка уже сохранена без этого поста, откройте её и добавьте пост."],
  ["en", "The deal is already saved without this post. Open it and add the post."],
] as const)("says that the deal is saved without the chosen post, and keeps its key: %s", async (locale, text) => {
  checkout.mockRejectedValue(Object.assign(new Error("server text"), { code: "AD_SALE_SAVED_WITHOUT_THIS_POST" }));
  const { onClose } = renderLauncher(locale);
  fireEvent.click(await screen.findByRole("button", { name: "Create sale" }));
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  // With a new key the next try would make a second deal.
  expect(sessionStorage.getItem("telegram-ad-sale:checkout-attempt:default")).toBe(checkout.mock.calls[0][0].payment.idempotencyKey);
});

it("passes on that a repeat is not expected, and tells a sale without its post from a failed one", async () => {
  checkout.mockResolvedValue({ sale: { id: "sale-1", placements: [] }, failures: [{ message: "The bot is not an admin" }] });
  const { onClose } = renderLauncher();
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await screen.findByText("The bot is not an admin");
  expect(checkout.mock.calls[0][0]).toMatchObject({ rejectReplay: true });
  expect(failed.mock.lastCall![0]).toBeInstanceOf(AdSalePostFailure);
  expect(failed.mock.lastCall![0]).toMatchObject({ reason: "The bot is not an admin" });
  expect(onClose).not.toHaveBeenCalled();
});
