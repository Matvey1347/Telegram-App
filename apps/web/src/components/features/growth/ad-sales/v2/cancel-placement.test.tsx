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

const track = vi.hoisted(() => vi.fn());
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track }) }));

const sale = { id: "sale", placements: [{ id: "p", telegramChannelId: "c", managedPostId: null }] } as unknown as TelegramAdSale;
const refresh = vi.fn(async () => undefined);
beforeEach(() => {
  refresh.mockClear(); vi.restoreAllMocks();
  vi.spyOn(telegramChannelsApi, "deleteManagedPost").mockResolvedValue({} as never);
  vi.spyOn(telegramAdSalesApi, "getSale").mockResolvedValue(sale);
  vi.spyOn(telegramAdSalesApi, "cancelPlacement").mockResolvedValue({} as never);
  const noop = vi.fn();
  render(<ToastProvider><AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="sale" setSelectedSaleId={noop} accounts={[]} channels={[]} productsByChannelId={{}}
    settings={undefined} rates={undefined} queryClient={new QueryClient()} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop}
    refreshSaleAfterMutation={refresh} /></ToastProvider>);
});

describe("cancelling one placement", () => {
  const withPost = (post: object) => ({ ...sale, placements: [{ ...sale.placements[0], ...post }] }) as TelegramAdSale;

  it("reads the placement again and does not cancel one that got another post meanwhile", async () => {
    vi.mocked(telegramAdSalesApi.getSale).mockResolvedValueOnce(withPost({ managedPostId: "post" }));
    await expect(act(sale, "cancel", sale.placements[0])).rejects.toThrow(/updated|changed|reload/i);
    vi.mocked(telegramAdSalesApi.getSale).mockRejectedValueOnce(new Error("offline"));
    await expect(act(sale, "cancel", sale.placements[0])).rejects.toThrow();
    expect(telegramAdSalesApi.cancelPlacement).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does not cancel a placement the fresh deal no longer has", async () => {
    vi.mocked(telegramAdSalesApi.getSale).mockResolvedValueOnce({ ...sale, placements: [] });
    await expect(act(sale, "cancel", sale.placements[0])).rejects.toThrow(/updated|changed|reload/i);
    expect(telegramAdSalesApi.cancelPlacement).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("cancels a placement together with its waiting post in one request", async () => {
    const waiting = withPost({ managedPostId: "post" });
    vi.mocked(telegramAdSalesApi.getSale).mockResolvedValueOnce(waiting);
    await act(waiting, "cancel", waiting.placements[0]);
    expect(telegramAdSalesApi.cancelPlacement).toHaveBeenCalledExactlyOnceWith("sale", "p", {}, true);
    expect(telegramChannelsApi.deleteManagedPost).not.toHaveBeenCalled();
  });

  it("does not cancel a placement whose post is out", async () => {
    const live = withPost({ managedPostId: "post", telegramPostId: "message" });
    vi.mocked(telegramAdSalesApi.getSale).mockResolvedValueOnce(live);
    await expect(act(live, "cancel", live.placements[0])).rejects.toThrow(/has a post/);
    expect(telegramAdSalesApi.cancelPlacement).not.toHaveBeenCalled();
  });

  it("cancels a placement without a post and touches no post", async () => {
    await act(sale, "cancel", sale.placements[0]);
    expect(telegramAdSalesApi.cancelPlacement).toHaveBeenCalledExactlyOnceWith("sale", "p", {}, true);
    expect(telegramChannelsApi.deleteManagedPost).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says why the server refuses a paid placement", async () => {
    vi.mocked(telegramAdSalesApi.cancelPlacement).mockRejectedValueOnce(new Error("Paid placement cannot be cancelled"));
    await expect(act(sale, "cancel", sale.placements[0])).rejects.toThrow();
    expect(telegramChannelsApi.deleteManagedPost).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("cancelling the publications of a deal", () => {
  const admitted = (id: string, status = "QUEUED", replayed = false) => ({ job: { id, status }, replayed }) as never;

  it("starts a job, hands it to the job layer and reads the deal again", async () => {
    track.mockClear();
    const cancel = vi.spyOn(telegramAdSalesApi, "cancelPublicationsJob").mockResolvedValue(admitted("job"));
    await act(sale, "delete-publications");
    expect(cancel).toHaveBeenCalledExactlyOnceWith("sale", expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/));
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job", status: "QUEUED" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("repeats a request whose answer was lost under its key, and starts anew when that job has ended", async () => {
    const cancel = vi.spyOn(telegramAdSalesApi, "cancelPublicationsJob")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(admitted("old", "PARTIAL", true))
      .mockResolvedValueOnce(admitted("new"));
    await expect(act(sale, "delete-publications")).rejects.toThrow();
    await act(sale, "delete-publications");
    const [first, second, third] = cancel.mock.calls.map(([, key]) => key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(track).toHaveBeenLastCalledWith({ id: "new", status: "QUEUED" });
  });
});
