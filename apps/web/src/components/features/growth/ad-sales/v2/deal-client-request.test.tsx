import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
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
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const sale = { id: "deal", advertiserId: "ann", advertiserName: "Ann", advertiserNameSnapshot: "Ann", advertiserTelegramSnapshot: "ann_lee", status: "CONFIRMED", origin: "DIRECT", sellerMemberId: null, assignedMemberId: null,
  settlementCurrency: "USD", updatedAt: "1", totalAgreedAmount: "0", totalPaidAmount: "0", outstandingAmount: "0", payments: [], placements: [] } as unknown as TelegramAdSale;

/** From the choice in the window to the body of the request. */
it("sends a chosen client under their own name and username", async () => {
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [
    { id: "boris", displayName: "Boris", telegramUsername: "boris_ads", totalSalesCount: 0 }] } as never);
  const save = vi.spyOn(telegramAdSalesApi, "saveSaleWorkflow").mockResolvedValue(sale);
  const noop = vi.fn(), client = new QueryClient();
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}><ToastProvider>
    <AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="deal" setSelectedSaleId={noop} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined}
      queryClient={client} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={async () => undefined} />
  </ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Edit: Client" }));
  fireEvent.click(await screen.findByRole("radio", { name: /Boris/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][1].sale).toEqual({ advertiserId: "boris", advertiserName: "Boris", advertiserContact: "boris_ads", advertiserTelegram: "boris_ads" });
});
