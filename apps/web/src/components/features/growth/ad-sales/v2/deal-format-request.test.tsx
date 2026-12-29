import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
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
afterEach(() => vi.unstubAllGlobals());

const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** The deal window over a server that answers the save with `event`; a failed save loads the deal again as `fresh`. */
function open(event: object, placement: object = {}, fresh?: (sale: TelegramAdSale) => TelegramAdSale) {
  const sale = { id: "deal", advertiserId: null, advertiserName: "Ann", status: "CONFIRMED", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1",
    totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [], placements: [{
      id: "news", telegramChannelId: "news", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "RESERVED", agreedPrice: "10",
      recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD", telegramAdProductId: "f48", topDurationMinutesSnapshot: 60,
      feedDurationHoursSnapshot: 48, isPermanentSnapshot: false, ...placement }] } as unknown as TelegramAdSale;
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(`${JSON.stringify(event)}\n`));
  vi.stubGlobal("fetch", fetch);
  const noop = vi.fn(), client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Window = () => {
    const [current, setCurrent] = useState(sale);
    return <AdSalesSaleDetailsDialog selectedSale={current} selectedSaleId="deal" setSelectedSaleId={noop} accounts={[]} channels={[{ id: "news", title: "News" }] as never}
      productsByChannelId={{ news: [{ id: "f24", name: "1/24", topDurationMinutes: 60 }, { id: "f48", name: "1/48", topDurationMinutes: 60 }] as never }} settings={undefined} rates={undefined}
      queryClient={client} setPostEditorPlacement={noop} setPostTitle={noop} setPostText={noop} setPostImages={noop} refreshSaleAfterMutation={async () => { if (fresh) setCurrent(fresh); }} />;
  };
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}><ToastProvider>
    <Window />
  </ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
  fireEvent.click(button("Edit: When"));
  return () => {
    const call = fetch.mock.calls.filter(([url]) => String(url).includes("edit-workflow")).at(-1);
    return call && (JSON.parse(String(call[1].body)) as { placements: object[] }).placements;
  };
}
const changeTime = () => fireEvent.change(screen.getByLabelText("Time"), { target: { value: "15:30" } });
const refused = { type: "error", code: "STREAM_ACTION_FAILED", message: "No" };

// The API before this change refuses a request with fields it does not know, so a save that leaves the format alone must not carry them.
it.each([
  ["a format of the channel", {}],
  ["two hours on top", { topDurationMinutesSnapshot: 120 }],
  ["a feed without a format of the channel", { telegramAdProductId: null, feedDurationHoursSnapshot: 72 }],
  ["no format at all", { telegramAdProductId: null, topDurationMinutesSnapshot: null, feedDurationHoursSnapshot: null }],
])("sends no format fields when only the time of a deal changes: %s", async (_case, placement) => {
  const sent = open(refused, placement);
  changeTime();
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(Object.keys(sent()![0]).sort()).toEqual(["agreedPrice", "currency", "expectedUpdatedAt", "id", "manualPriceReason", "minimumPrice", "recommendedPrice", "scheduledAt", "timezone"]);
});

const timeRefused = { type: "error", code: "AD_FORMAT_SAVED_TIME_KEPT", message: "x", params: { reason: "Too many scheduled messages", placementId: "news" } };
const saved = "The new format is saved, but the publication time stays as it was. Telegram did not accept the new time: Too many scheduled messages";
const inWindow = () => screen.queryAllByRole("alert").filter((item) => item.closest("dialog")).map((item) => item.textContent);
/** The deal after the server stored the format alone. */
const withFormat = (change: object = {}) => (sale: TelegramAdSale) => ({ ...sale, updatedAt: "2", placements: sale.placements.map((item) =>
  ({ ...item, updatedAt: "2", telegramAdProductId: "f24", feedDurationHoursSnapshot: 24, ...change })) }) as TelegramAdSale;

it("says that the format is saved and the time is not, and a retry sends only the time, for the deal as it is now", async () => {
  const sent = open(timeRefused, {}, withFormat());
  fireEvent.click(button("1/24"));
  changeTime();
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(sent()).toEqual([expect.objectContaining({ expectedUpdatedAt: "1", telegramAdProductId: "f24", topDurationMinutes: 60 })]));
  await waitFor(() => expect(inWindow()).toEqual([saved]));
  // Nothing typed is lost and the window does not ask to load the deal again.
  expect(screen.getByLabelText("Time")).toHaveValue("15:30");
  expect(screen.queryByRole("button", { name: /Reload/ })).toBeNull();
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(sent()).toEqual([expect.objectContaining({ expectedUpdatedAt: "2", scheduledAt: "2030-03-01T15:30:00.000Z" })]));
  expect(sent()![0]).not.toHaveProperty("telegramAdProductId");
  expect(sent()![0]).not.toHaveProperty("topDurationMinutes");
});

it("asks to load the deal again when somebody else has changed the format since", async () => {
  const sent = open(timeRefused, {}, withFormat({ telegramAdProductId: "f48", feedDurationHoursSnapshot: 48, topDurationMinutesSnapshot: 180 }));
  fireEvent.click(button("1/24"));
  changeTime();
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(await screen.findByRole("button", { name: /Reload/ })).toBeVisible();
});

it("explains in the window why a post waiting in Telegram cannot be moved now, and keeps the time typed", async () => {
  open({ type: "error", code: "AD_POST_MOVE_TOO_CLOSE", message: "x" });
  changeTime();
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(inWindow()).toEqual([expect.stringContaining("more than 10 minutes ahead")]));
  expect(screen.getByLabelText("Time")).toHaveValue("15:30");
});
