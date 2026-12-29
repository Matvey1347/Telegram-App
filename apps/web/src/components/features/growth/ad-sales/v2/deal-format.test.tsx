import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const chosen = () => screen.getAllByRole("button", { pressed: true }).map((chip) => chip.textContent);
function open(...placements: object[]) {
  const onSave = vi.fn(async () => undefined);
  const sale = { id: "a", advertiserId: null, advertiserName: "Ann", status: "CONFIRMED", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1",
    totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [], placements: placements.map((extra, index) => ({
      id: ["news", "city", "old"][index], telegramChannelId: ["news", "city", "old"][index], scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1",
      status: "RESERVED", agreedPrice: "10", recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD",
      telegramAdProductId: "f48", topDurationMinutesSnapshot: 60, feedDurationHoursSnapshot: 48, isPermanentSnapshot: false, ...extra })) } as unknown as TelegramAdSale;
  const products = [{ id: "f24", name: "1/24", topDurationMinutes: 60 }, { id: "f48", name: "1/48", topDurationMinutes: 60 }, { id: "retired", name: "1/72", isActive: false, topDurationMinutes: 60 }] as never;
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={new QueryClient()}><ToastProvider><SaleDetailsModal open sale={sale} accounts={[]} settings={undefined} rates={undefined}
      channels={[{ id: "news", title: "News" }, { id: "city", title: "City" }, { id: "old", title: "Old" }] as never} productsByChannelId={{ news: products, city: products, old: products }}
      onClose={vi.fn()} onAction={vi.fn(async () => undefined)} onSave={onSave} /></ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>);
  fireEvent.click(button("Edit: When"));
  return { onSave, saved: () => (onSave.mock.lastCall as unknown as [unknown, { placements: object[] }])[1].placements };
}

it("keeps one hour on top until another time is chosen, and leaves time and price", async () => {
  const { saved } = open({});
  expect(chosen()).toEqual(["1/48"]);
  expect(screen.getByText("On top: 1 h")).toBeInTheDocument();
  fireEvent.click(button("Edit"));
  fireEvent.click(button("2 h"));
  expect(chosen()).toEqual(["2/48", "2 h"]);
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ id: "news", telegramAdProductId: "f48", topDurationMinutes: 120,
    scheduledAt: "2030-03-01T10:00:00.000Z", agreedPrice: 10 })]));
});

it("keeps a sold inactive format selected while allowing its top time to change", async () => {
  // The format no longer appears in the channel's active price list.
  const { saved } = open({ telegramAdProductId: "retired", feedDurationHoursSnapshot: 72 });
  expect(chosen()).toEqual(["1/72"]);
  expect(screen.getAllByRole("button", { name: "1/72" })).toHaveLength(1);
  fireEvent.click(button("Edit"));
  fireEvent.click(button("2 h"));
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ telegramAdProductId: "retired", topDurationMinutes: 120 })]));
});

it("keeps a sold inactive product when its feed is chosen for all placements", async () => {
  const { saved } = open({ telegramAdProductId: "retired", feedDurationHoursSnapshot: 72 }, {});
  fireEvent.click(button("Date, time or format for all"));
  fireEvent.click(button("1/72"));
  fireEvent.click(button("Apply to all"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ id: "city", feedDurationHours: 72 })]));
});

it("shows a deal sold as 2/48 and takes it back to one hour", async () => {
  const { saved } = open({ topDurationMinutesSnapshot: 120 });
  expect(chosen()).toEqual(["2/48"]);
  expect(screen.getByText("On top: 2 h")).toBeInTheDocument();
  fireEvent.click(button("Edit"));
  fireEvent.click(button("1 h"));
  expect(chosen()).toEqual(["1/48", "1 h"]);
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ telegramAdProductId: "f48", topDurationMinutes: 60 })]));
});

it("takes any number of hours on top", async () => {
  const { saved } = open({});
  fireEvent.click(button("Edit"));
  fireEvent.click(button("Other"));
  fireEvent.change(screen.getByRole("textbox", { name: "Own number of hours on top" }), { target: { value: "5" } });
  expect(chosen()).toEqual(["5/48", "Other"]);
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ telegramAdProductId: "f48", topDurationMinutes: 300 })]));
});

it("changes the feed to one the channel has no format for, at the same price", async () => {
  const { saved } = open({});
  fireEvent.click(button("1/72"));
  expect(chosen()).toEqual(["1/72"]);
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ telegramAdProductId: null, feedDurationHours: 72, topDurationMinutes: 60, agreedPrice: 10 })]));
});

it("does not offer another format or time on top once the ad is published", () => {
  open({ status: "PUBLISHED", publishedAt: "2026-03-01T10:00:00.000Z" });
  expect(screen.queryByRole("button", { name: "1/72" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(screen.getByText("The format cannot be changed after the ad is published.")).toBeInTheDocument();
});

it("gives three hours on top to every placement still ahead", async () => {
  const { saved } = open({}, {}, { status: "PUBLISHED", publishedAt: "2026-03-01T10:00:00.000Z" });
  fireEvent.click(button("Date, time or format for all"));
  fireEvent.click(button("3 h"));
  fireEvent.click(button("Apply to all"));
  await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ id: "news", telegramAdProductId: "f48", topDurationMinutes: 180 }),
    expect.objectContaining({ id: "city", telegramAdProductId: "f48", topDurationMinutes: 180 })]));
});
