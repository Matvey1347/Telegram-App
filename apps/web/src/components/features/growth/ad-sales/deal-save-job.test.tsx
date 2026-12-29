import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, WorkspaceJob } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { workspaceJobKeys } from "@/lib/query-keys";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./v2/use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
const track = vi.hoisted(() => vi.fn());
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));
afterEach(() => { vi.restoreAllMocks(); track.mockReset(); });

const sale = { id: "deal", advertiserId: null, advertiserName: "Ann", status: "CONFIRMED", origin: "DIRECT", sellerMemberId: null, assignedMemberId: null,
  settlementCurrency: "USD", updatedAt: "1", totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [], placements: [{
    id: "news", telegramChannelId: "news", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "RESERVED", agreedPrice: "10",
    recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD" }] } as unknown as TelegramAdSale;
const job = (changes: object = {}) => ({ id: "job", kind: "ad_sale.edit", status: "RUNNING", failures: [], ...changes }) as unknown as WorkspaceJob;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const inWindow = () => screen.queryAllByRole("alert").filter((item) => item.closest("dialog")).map((item) => item.textContent);

function open(design: "v2" | "classic" = "v2") {
  const save = vi.spyOn(telegramAdSalesApi, "saveSaleJob").mockResolvedValue({ job: job(), replayed: false });
  const close = vi.fn(), noop = vi.fn(), refresh = vi.fn(async () => undefined), client = new QueryClient();
  const view = render(<AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}><ToastProvider>
    <AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId="deal" setSelectedSaleId={close} accounts={[]} channels={[{ id: "news", title: "News" }] as never} productsByChannelId={{}}
      settings={undefined} rates={undefined} queryClient={client} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={refresh} />
  </ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
  const end = (changes: object) => act(async () => { client.setQueryData(workspaceJobKeys.detail("job"), job(changes)); });
  return { save, close, refresh, end, view };
}
const moveTo = (time: string) => {
  fireEvent.click(button("Edit: When"));
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: time } });
  fireEvent.click(button("Save changes"));
};

describe("saving a deal as a job", () => {
  it("may be closed once the server has the edits, and asks about nothing", async () => {
    const { close, save } = open();
    let answer: (value: never) => void = () => undefined;
    save.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    moveTo("15:30");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(button("Back")).toBeDisabled();
    await act(async () => answer({ job: job(), replayed: false } as never));
    expect(track).toHaveBeenCalledWith(job());
    fireEvent.click(button("Back"));
    fireEvent.click(button("Close"));
    expect(close).toHaveBeenCalledWith(null);
  });

  it("still asks about a payment typed halfway: the job does not hold it", async () => {
    const { close } = open();
    fireEvent.click(button("Record payment"));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "7" } });
    fireEvent.click(button("Back"));
    moveTo("15:30");
    await waitFor(() => expect(track).toHaveBeenCalled());
    fireEvent.click(button("Back"));
    fireEvent.click(button("Close"));
    expect(close).not.toHaveBeenCalled();
    expect(screen.getAllByText("Discard changes?").length).toBeGreaterThan(0);
  });

  it("does not close the deal opened after the one that was being saved", async () => {
    const { close, save, end, view } = open("classic");
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Boris" } });
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await act(async () => undefined);
    view.unmount();
    await end({ status: "SUCCEEDED" });
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps what was typed and says why the job has stopped", async () => {
    const { save, refresh, end } = open();
    moveTo("15:30");
    await waitFor(() => expect(track).toHaveBeenCalled());
    expect(refresh).not.toHaveBeenCalled();
    await end({ status: "FAILED", failures: [{ error: { code: "AD_SALE_EDIT_FAILED", message: "Too many scheduled messages" } }] });
    await waitFor(() => expect(inWindow()).toEqual(["Too many scheduled messages"]));
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("Time")).toHaveValue("15:30");
    // Another press is another request: the job of the first one has ended.
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][2]).not.toBe(save.mock.calls[0][2]);
  });

  it("tells a known reason in the language of the interface", async () => {
    const { end } = open();
    moveTo("15:30");
    await waitFor(() => expect(track).toHaveBeenCalled());
    await end({ status: "PARTIAL", failures: [{ error: { code: "AD_SALE_EDIT_TIME_PASSED", message: "raw" } }] });
    await waitFor(() => expect(inWindow()).toHaveLength(1));
    expect(inWindow()).not.toContain("raw");
  });

  it("sends nothing when nothing was changed", async () => {
    const { save, close } = open("classic");
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(close).toHaveBeenCalledWith(null));
    expect(save).not.toHaveBeenCalled();
  });
});
