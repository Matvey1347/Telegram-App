import { render } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi, telegramChannelsApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { AdSalesSaleDetailsDialog } from "../ad-sales-sale-details-dialog";
import type { SaleDetailsModal } from "../ad-sales-sale-details-modal";

let act: React.ComponentProps<typeof SaleDetailsModal>["onAction"];
vi.mock("../ad-sales-sale-details-modal", () => ({ SaleDetailsModal: ({ onAction }: { onAction: typeof act }) => { act = onAction; return null; } }));

const sale = { id: "sale", placements: [{ id: "p", telegramChannelId: "c", managedPostId: "post" }] } as unknown as TelegramAdSale;
const calls: string[] = [];
const refresh = vi.fn(async () => undefined);
beforeEach(() => {
  calls.length = 0; refresh.mockClear(); vi.restoreAllMocks();
  vi.spyOn(telegramChannelsApi, "deleteManagedPost").mockImplementation(async (channel, post) => { calls.push(`delete ${channel}/${post}`); return {} as never; });
  vi.spyOn(telegramAdSalesApi, "cancelPlacement").mockImplementation(async (id, placement) => { calls.push(`cancel ${id}/${placement}`); return {} as never; });
  const noop = vi.fn();
  render(<ToastProvider><AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="sale" setSelectedSaleId={noop} accounts={[]} channels={[]} productsByChannelId={{}}
    settings={undefined} rates={undefined} queryClient={new QueryClient()} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop}
    refreshSaleAfterMutation={refresh} /></ToastProvider>);
});

describe("cancelling one placement", () => {
  it("takes the scheduled post off first, then cancels the placement", async () => {
    await act(sale, "cancel", sale.placements[0]);
    expect(calls).toEqual(["delete c/post", "cancel sale/p"]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("leaves the placement alone when Telegram did not give the post back", async () => {
    vi.mocked(telegramChannelsApi.deleteManagedPost).mockRejectedValueOnce(new Error("Telegram is busy"));
    await expect(act(sale, "cancel", sale.placements[0])).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
