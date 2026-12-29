import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PAYMENT_KEY_TAKEN, type TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { api } from "@/lib/http/api-client";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./v2/use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn() }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const sale = { id: "deal", advertiserName: "Ann", status: "RESERVED", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [],
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "RESERVED",
    agreedPrice: "10", recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD" }] } as unknown as TelegramAdSale;
const adapter = api.defaults.adapter;
let sent: { idempotencyKey: string; amount: number }[];
/** What the server says to the next payment; nothing at all is a broken connection. */
let reply: { status: number; message: string } | null;

beforeEach(() => {
  window.localStorage.clear();
  sent = [];
  // Only the network is replaced: the client, the deal's own handler and the form are the real ones.
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const response = (status: number, data: unknown): AxiosResponse => ({ status, statusText: "", headers: {}, config, data });
    if (!config.url?.endsWith("/payments")) return response(200, []);
    sent.push(JSON.parse(String(config.data)));
    if (!reply) throw new AxiosError("Network Error", "ERR_NETWORK", config);
    throw new AxiosError("Refused", undefined, config, null, response(reply.status, { message: reply.message }));
  };
});
afterEach(() => { api.defaults.adapter = adapter; });

const button = (name: string) => screen.getByRole("button", { name });
const warning = () => screen.queryByText(/will not be recorded twice/);
function open() {
  const noop = vi.fn();
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
      <AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="deal" setSelectedSaleId={noop} channels={[]} productsByChannelId={{}}
        accounts={[{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[]} settings={undefined} rates={undefined}
        queryClient={new QueryClient()} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={async () => undefined} />
    </ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>);
  fireEvent.click(button("Record payment"));
}
async function pay(next: typeof reply) {
  reply = next;
  const calls = sent.length + 1;
  fireEvent.click(button("Record payment"));
  await waitFor(() => expect(sent).toHaveLength(calls));
  await waitFor(() => expect(button("Record payment")).toBeEnabled());
}

it("takes the server's refusal for a refusal in the v2 window, and only a lost answer for no answer", async () => {
  open();
  await pay({ status: 400, message: "Account not found" });
  expect(screen.getAllByText("Account not found").length).toBeGreaterThan(0);
  expect(warning()).toBeNull();
  expect(screen.getByLabelText("Amount (USD)")).toBeEnabled();

  await pay(null);
  expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
  expect(warning()).toBeInTheDocument();

  await pay({ status: 409, message: "Payment changed concurrently; retry the request" });
  expect(sent[2]).toEqual(sent[1]);
  expect(warning()).toBeInTheDocument();

  await pay({ status: 409, message: PAYMENT_KEY_TAKEN });
  expect(sent[3]).toEqual(sent[1]);
  expect(warning()).toBeNull();
});
