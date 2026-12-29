import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { AdSalesSaleDetailsDialog } from "../ad-sales-sale-details-dialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn() }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const sale = { id: "deal", advertiserId: "ann", advertiserName: "Ann", advertiserNameSnapshot: "Ann", advertiserTelegramSnapshot: "ann_lee", status: "CONFIRMED", origin: "DIRECT", sellerMemberId: null, assignedMemberId: null,
  settlementCurrency: "USD", updatedAt: "1", totalAgreedAmount: "0", totalPaidAmount: "0", outstandingAmount: "0", payments: [], placements: [] } as unknown as TelegramAdSale;

const named = { ...sale, advertiserId: null, advertiserName: "ann_shop", advertiserNameSnapshot: "ann_shop", advertiserTelegramSnapshot: null } as TelegramAdSale;
const ann = { id: "ann", displayName: "Ann", telegramUsername: "ann_shop", totalSalesCount: 0 };
const boris = { id: "boris", displayName: "Boris", telegramUsername: "boris_ads", totalSalesCount: 0 };

afterEach(() => vi.restoreAllMocks());

function openClient(selectedSale: TelegramAdSale) {
  const search = vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([ann] as never);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [boris] } as never);
  const save = vi.spyOn(telegramAdSalesApi, "saveSaleJob").mockResolvedValue({ job: { id: "job", status: "SUCCEEDED", failures: [] }, replayed: false } as never);
  const noop = vi.fn(), client = new QueryClient();
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}><ToastProvider>
    <AdSalesSaleDetailsDialog selectedSale={selectedSale} selectedSaleId="deal" setSelectedSaleId={noop} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined}
      queryClient={client} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={async () => undefined} />
  </ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Edit: Client" }));
  const sent = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    return save.mock.calls[0][1].sale;
  };
  return { search, sent, field: screen.getByRole("textbox", { name: "Client" }) };
}

/** From the choice in the window to the body of the request. */
it("sends a chosen client under their own name and username", async () => {
  const { sent } = openClient(sale);
  fireEvent.click(await screen.findByRole("radio", { name: /Boris/ }));
  expect(await sent()).toEqual({ advertiserId: "boris", advertiserName: "Boris", advertiserContact: "boris_ads", advertiserTelegram: "boris_ads" });
});

it("shows the name of a deal without a client record and leaves it alone when only the origin changes", async () => {
  const { field, search, sent } = openClient(named);
  expect(field).toHaveValue("ann_shop");
  // Longer than the pause before a search: an untouched name must not turn into the client it resembles.
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(search).not.toHaveBeenCalled();
  expect(screen.queryByText(/Not in the base yet/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Origin" }));
  fireEvent.click(await screen.findByRole("option", { name: /Repeat/ }));
  expect(await sent()).toEqual({ origin: "REPEAT" });
});

it("looks the same name up again once it is typed, so the client found by it can be chosen", async () => {
  const { field, search, sent } = openClient({ ...named, advertiserName: "Ann", advertiserNameSnapshot: "Ann" });
  fireEvent.change(field, { target: { value: "" } });
  fireEvent.change(field, { target: { value: "Ann" } });
  fireEvent.click(await screen.findByRole("radio", { name: /Ann/ }));
  expect(search).toHaveBeenCalledWith({ q: "Ann", limit: 20 });
  expect(await sent()).toMatchObject({ advertiserId: "ann", advertiserName: "Ann" });
});

it("saves a cleared name as a sale without a client", async () => {
  const { field, sent } = openClient(named);
  fireEvent.change(field, { target: { value: "" } });
  expect(await sent()).toEqual({ advertiserId: null, advertiserName: "Direct sale", advertiserContact: null, advertiserTelegram: null });
});

it("does not put the stored name of a sale without a client into the field", () => {
  expect(openClient({ ...named, advertiserName: "Direct sale", advertiserNameSnapshot: "Direct sale" }).field).toHaveValue("");
});
