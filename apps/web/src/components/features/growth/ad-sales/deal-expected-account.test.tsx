import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi, type Account } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
const auth = vi.hoisted(() => ({ access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));
vi.mock("./v2/use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn() }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const account = (id: string, name: string, patch: Partial<Account> = {}) => ({ id, name, currency: "UAH", isActive: true, ...patch }) as Account;
const accounts = [account("main", "Main"), account("cash", "Cash"), account("old", "Archived", { isActive: false }), account("usd", "Dollars", { currency: "USD" })];
const placement = { id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "RESERVED",
  agreedPrice: "400", recommendedPrice: "400", minimumPrice: "0", paidAllocatedAmount: "0", currency: "UAH" };
const unpaid = (expectedAccountId: string | null, patch: object = {}) => ({ id: "deal", advertiserId: null, advertiserName: "Ann", status: "CONFIRMED", origin: "DIRECT", sellerMemberId: null, assignedMemberId: null,
  settlementCurrency: "UAH", updatedAt: "1", totalAgreedAmount: "400", totalPaidAmount: "0", outstandingAmount: "400", payments: [], placements: [placement], expectedAccountId, ...patch }) as unknown as TelegramAdSale;

function open(sale: TelegramAdSale, { known = accounts, design = "v2" as "v2" | "classic" } = {}) {
  vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [] } as never);
  const save = vi.spyOn(telegramAdSalesApi, "saveSaleJob").mockResolvedValue({ job: { id: "job", status: "SUCCEEDED", failures: [] }, replayed: false } as never);
  const pay = vi.spyOn(telegramAdSalesApi, "createPayment").mockResolvedValue({} as never);
  const noop = vi.fn(), client = new QueryClient();
  render(<AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}><ToastProvider>
    <AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="deal" setSelectedSaleId={noop} accounts={known} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined}
      queryClient={client} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={async () => undefined} />
  </ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
  const sent = async () => {
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    return save.mock.calls[0][1].sale;
  };
  return { pay, sent };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const label = "Account the money will come to";
const field = () => screen.queryByRole("button", { name: label });
const choose = async (name: RegExp) => {
  fireEvent.click(field()!);
  fireEvent.click(await screen.findByRole("option", { name }));
};
const money = () => fireEvent.click(button("Edit: Payment"));
const changeOrigin = async () => {
  fireEvent.click(button("Edit: Client"));
  fireEvent.click(button("Origin"));
  fireEvent.click(await screen.findByRole("option", { name: /Repeat/ }));
};

beforeEach(() => { auth.access = { isOwner: true, permissionKeys: [] }; });
afterEach(() => vi.restoreAllMocks());

it("shows on the card where the money of an unpaid deal is expected, and saves another account", async () => {
  const { sent } = open(unpaid("cash"));
  expect(screen.getByRole("region", { name: "Payment" })).toHaveTextContent(`${label}Cash`);
  money();
  expect(field()).toHaveTextContent("Cash");
  fireEvent.click(field()!);
  // Only accounts a payment can be recorded on are offered.
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([expect.stringContaining("Not chosen"), expect.stringContaining("Main"), expect.stringContaining("Cash")]);
  fireEvent.click(screen.getByRole("option", { name: /Main/ }));
  expect(await sent()).toEqual({ expectedAccountId: "main" });
});

it("clears the account", async () => {
  const { sent } = open(unpaid("cash"));
  money();
  await choose(/Not chosen/);
  expect(await sent()).toEqual({ expectedAccountId: null });
});

// The server refuses an account that is closed or hidden, and with it everything else that is being saved.
it.each([["usable", "cash"], ["archived", "old"], ["deleted or hidden from this member", "gone"], ["not chosen", null]])(
  "does not send an account nobody changed: %s", async (_name, id) => {
    const { sent } = open(unpaid(id));
    await changeOrigin();
    expect(await sent()).toEqual({ origin: "REPEAT" });
  });

it.each([["cash", "cash"], ["old", "main"], ["usd", "main"], ["gone", "main"], [null, "main"]])(
  "starts a new payment with the expected account when it can be used (%s)", async (id, used) => {
    const { pay } = open(unpaid(id));
    fireEvent.click(button("Record payment"));
    fireEvent.click(button("Record payment"));
    await waitFor(() => expect(pay).toHaveBeenCalledOnce());
    expect(pay.mock.calls[0][1]).toMatchObject({ accountId: used, amount: 400 });
  });

it("lets a payment that waits behind another screen follow the new account", async () => {
  open(unpaid("cash"));
  fireEvent.click(button("Record payment"));
  expect(button("Cash")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Back"));
  money();
  await choose(/Main/);
  fireEvent.click(button(/Record payment/));
  expect(button("Main")).toHaveAttribute("aria-pressed", "true");
  expect(button("Cash")).toHaveAttribute("aria-pressed", "false");
});

it.each([
  ["paid", { payments: [{ id: "pay", accountId: "main", amount: "400", currency: "UAH", paidAt: "2030-02-01T10:00:00.000Z", status: "RECORDED", allocations: [] }], totalPaidAmount: "400", outstandingAmount: "0" }],
  ["free", { financeSkipped: true, totalAgreedAmount: "0", outstandingAmount: "0" }], ["cancelled", { status: "CANCELLED" }]])(
  "asks for no expected account in a %s deal", (_name, patch) => {
    open(unpaid("cash", patch));
    expect(screen.queryByText(label)).toBeNull();
    money();
    expect(field()).toBeNull();
  });

it("opens and saves for a member who sees no accounts, without naming the hidden one", async () => {
  auth.access = { isOwner: false, permissionKeys: ["adSales.sales.view", "adSales.sales.editAny"] };
  const { sent } = open(unpaid("cash"), { known: [] });
  expect(screen.queryByText(label)).toBeNull();
  money();
  expect(field()).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(button("Back"));
  await changeOrigin();
  expect(await sent()).toEqual({ origin: "REPEAT" });
});

it("leaves the classic deal card as it was", () => {
  open(unpaid("cash"), { design: "classic" });
  expect(screen.getByRole("dialog")).toHaveTextContent("Ann");
  expect(screen.queryByText(/expected account|money will come/i)).toBeNull();
});

it.each([
  ["unpaid", {}],
  ["paid", { payments: [{ id: "pay", amount: "400", currency: "UAH", paidAt: "2030-02-01T10:00:00.000Z", status: "ACTIVE", allocations: [] }], totalPaidAmount: "400", outstandingAmount: "0" }],
])("opens and saves a %s deal when account fields are absent", async (_kind, patch) => {
  auth.access = { isOwner: false, permissionKeys: ["adSales.sales.view", "adSales.sales.editAny"] };
  const sale = unpaid(null, patch) as TelegramAdSale & { expectedAccountId?: string | null };
  delete sale.expectedAccountId;
  const { sent } = open(sale, { known: [] });
  await changeOrigin();
  expect(await sent()).toEqual({ origin: "REPEAT" });
});
