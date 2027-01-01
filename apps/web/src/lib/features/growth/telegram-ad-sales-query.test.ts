import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { TelegramAdSale } from "@telegram-system/shared";
import {
  accountKeys,
  dashboardKeys,
  memberFinanceKeys,
  networkKeys,
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import {
  invalidateTelegramAdSaleCheckoutFailure,
  invalidateTelegramAdSalesDerivedQueries,
  invalidateTelegramAdSaleReads,
  invalidateCrmPurchasesForSales,
  reconcileTelegramAdSaleCache,
  shouldLoadAdSalesWorkspaceTimezone,
  telegramAdSalesKeys,
} from "./telegram-ad-sales-query";
import { telegramCrmKeys } from "./telegram-crm-query";

describe("Ad Sales workspace timezone query", () => {
  it("loads timezone only for calendar, an open editor, or sale details", () => {
    expect(shouldLoadAdSalesWorkspaceTimezone("sales", false, false)).toBe(
      false,
    );
    expect(shouldLoadAdSalesWorkspaceTimezone("clients", false, false)).toBe(
      false,
    );
    expect(shouldLoadAdSalesWorkspaceTimezone("calendar", false, false)).toBe(
      true,
    );
    expect(shouldLoadAdSalesWorkspaceTimezone("sales", true, false)).toBe(true);
    expect(shouldLoadAdSalesWorkspaceTimezone("sales", false, true)).toBe(true);
  });
});

function sale(
  id: string,
  status = "DRAFT",
  advertiserId = "advertiser-1",
) {
  return { id, status, advertiserId } as TelegramAdSale;
}

function page(items: TelegramAdSale[], pageNumber: number, totalItems = items.length) {
  return {
    items,
    pagination: {
      page: pageNumber,
      pageSize: 2,
      totalItems,
      totalPages: Math.ceil(totalItems / 2),
      hasNextPage: pageNumber < Math.ceil(totalItems / 2),
      hasPreviousPage: pageNumber > 1,
    },
  };
}

describe("telegram-ad-sales cache reconciliation", () => {
  it("keeps server search and page two as distinct list scopes", () => {
    const firstPage = telegramAdSalesKeys.list({ page: 1, pageSize: 50, search: "Acme" });
    const matchingSecondPage = telegramAdSalesKeys.list({ page: 2, pageSize: 50, search: "Acme" });
    const differentSearch = telegramAdSalesKeys.list({ page: 2, pageSize: 50, search: "Beta" });

    expect(matchingSecondPage).not.toEqual(firstPage);
    expect(matchingSecondPage).not.toEqual(differentSearch);
  });

  it("creates only in matching page-one scopes and never inserts into page two", () => {
    const queryClient = new QueryClient();
    const firstDrafts = telegramAdSalesKeys.list({ page: 1, pageSize: 2, status: "DRAFT" });
    const secondDrafts = telegramAdSalesKeys.list({ page: 2, pageSize: 2, status: "DRAFT" });
    const firstConfirmed = telegramAdSalesKeys.list({ page: 1, pageSize: 2, status: "CONFIRMED" });
    queryClient.setQueryData(firstDrafts, page([sale("old")], 1, 3));
    queryClient.setQueryData(secondDrafts, page([sale("older")], 2, 3));
    queryClient.setQueryData(firstConfirmed, page([], 1, 0));

    reconcileTelegramAdSaleCache(queryClient, {
      type: "create",
      sale: sale("new"),
    });

    expect(queryClient.getQueryData(firstDrafts)).toMatchObject({
      items: [{ id: "new" }, { id: "old" }],
      pagination: { totalItems: 4, totalPages: 2 },
    });
    expect(queryClient.getQueryData(secondDrafts)).toMatchObject({
      items: [{ id: "older" }],
      pagination: { totalItems: 3 },
    });
    expect(queryClient.getQueryData(firstConfirmed)).toMatchObject({
      items: [],
      pagination: { totalItems: 0 },
    });
  });

  it("refetches searched scopes instead of guessing create membership", () => {
    const queryClient = new QueryClient();
    const searched = telegramAdSalesKeys.list({
      page: 1,
      pageSize: 2,
      search: "Acme",
    });
    const current = page([sale("old")], 1, 1);
    queryClient.setQueryData(searched, current);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    reconcileTelegramAdSaleCache(queryClient, {
      type: "create",
      sale: sale("unrelated"),
    });

    expect(queryClient.getQueryData(searched)).toEqual(current);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: searched, exact: true });
  });

  it("updates only containing rows and removes rows that leave a filter", () => {
    const queryClient = new QueryClient();
    const firstDrafts = telegramAdSalesKeys.list({ page: 1, status: "DRAFT" });
    const secondDrafts = telegramAdSalesKeys.list({ page: 2, status: "DRAFT" });
    const confirmed = telegramAdSalesKeys.list({ page: 1, status: "CONFIRMED" });
    queryClient.setQueryData(firstDrafts, page([sale("sale-1")], 1, 3));
    queryClient.setQueryData(secondDrafts, page([sale("sale-2")], 2, 3));
    queryClient.setQueryData(confirmed, page([], 1, 0));

    const updated = sale("sale-1", "CONFIRMED");
    reconcileTelegramAdSaleCache(queryClient, { type: "update", sale: updated });

    expect(queryClient.getQueryData(firstDrafts)).toMatchObject({
      items: [],
      pagination: { totalItems: 2, totalPages: 1 },
    });
    expect(queryClient.getQueryData(secondDrafts)).toMatchObject({
      items: [{ id: "sale-2" }],
      pagination: { totalItems: 3 },
    });
    expect(queryClient.getQueryData(confirmed)).toMatchObject({
      items: [],
      pagination: { totalItems: 0 },
    });
  });

  it("invalidates all valuations without replacing the default valuation with a raw edit response", () => {
    const client = new QueryClient();
    const defaultKey = telegramAdSalesKeys.detail("sale-1");
    const selectedKey = telegramAdSalesKeys.detail("sale-1", "USD");
    const defaultSale = { ...sale("sale-1"), displayAgreedAmount: { amount: "738", currency: "UAH" } };
    client.setQueryData(defaultKey, defaultSale);
    client.setQueryData(selectedKey, { ...sale("sale-1"), displayAgreedAmount: { amount: "18", currency: "USD" } });

    reconcileTelegramAdSaleCache(client, { type: "update", sale: sale("sale-1", "CONFIRMED") });

    expect(client.getQueryData(defaultKey)).toEqual(defaultSale);
    expect(client.getQueryState(defaultKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(selectedKey)?.isInvalidated).toBe(true);
    client.clear();
  });

  it("refreshes the paid totals of a currency-specific list after a sale edit", () => {
    const client = new QueryClient();
    const key = telegramAdSalesKeys.list({ page: 1, displayCurrency: "UAH" });
    const row = { ...sale("sale-1"), displayReceived: [{ amount: "738", currency: "UAH" }] };
    client.setQueryData(key, page([row], 1));

    reconcileTelegramAdSaleCache(client, { type: "update", sale: sale("sale-1", "CONFIRMED") });

    expect(client.getQueryData(key)).toEqual(page([row], 1));
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    client.clear();
  });

  it("respects advertiser filters for create and update membership", () => {
    const queryClient = new QueryClient();
    const advertiserOne = telegramAdSalesKeys.list({ page: 1, advertiserId: "advertiser-1" });
    const advertiserTwo = telegramAdSalesKeys.list({ page: 1, advertiserId: "advertiser-2" });
    queryClient.setQueryData(advertiserOne, page([], 1, 0));
    queryClient.setQueryData(advertiserTwo, page([], 1, 0));

    reconcileTelegramAdSaleCache(queryClient, { type: "create", sale: sale("sale-1") });

    expect(queryClient.getQueryData(advertiserOne)).toMatchObject({ items: [{ id: "sale-1" }] });
    expect(queryClient.getQueryData(advertiserTwo)).toMatchObject({ items: [] });
  });

  it("deletes only containing rows, totals and exact detail", () => {
    const queryClient = new QueryClient();
    const first = telegramAdSalesKeys.list({ page: 1 });
    const second = telegramAdSalesKeys.list({ page: 2 });
    queryClient.setQueryData(first, page([sale("sale-1"), sale("sale-2")], 1, 3));
    queryClient.setQueryData(second, page([sale("sale-3")], 2, 3));
    queryClient.setQueryData(telegramAdSalesKeys.detail("sale-1"), sale("sale-1"));

    reconcileTelegramAdSaleCache(queryClient, { type: "delete", saleId: "sale-1" });

    expect(queryClient.getQueryData(first)).toMatchObject({
      items: [{ id: "sale-2" }],
      pagination: { totalItems: 2, totalPages: 1 },
    });
    expect(queryClient.getQueryData(second)).toMatchObject({
      items: [{ id: "sale-3" }],
      pagination: { totalItems: 3 },
    });
    expect(queryClient.getQueryData(telegramAdSalesKeys.detail("sale-1"))).toBeUndefined();
  });
});

describe("checkout stream uncertainty", () => {
  it("invalidates persisted cash and recognition views when the final stream result is lost", async () => {
    const client = new QueryClient();
    const keys = [
      telegramAdSalesKeys.list({ page: 1 }),
      accountKeys.transactions(),
      accountKeys.accounts(),
      dashboardKeys.summary(),
      memberFinanceKeys.all(),
      telegramChannelKeys.financialSummary("affected"),
      telegramCrmKeys.purchases("advertiser"),
    ];
    const unaffected = [
      telegramChannelKeys.financialSummary("other-channel"),
      telegramCrmKeys.purchases("other-advertiser"),
      telegramAdSalesKeys.detail("unrelated-sale"),
    ];
    for (const key of [...keys, ...unaffected]) client.setQueryData(key, {});
    await invalidateTelegramAdSaleCheckoutFailure(client, {
      financeSkipped: false,
      advertiserId: "advertiser",
      placements: [{ channelId: "affected" }],
    });
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of unaffected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it("does not refresh cash/account balances after uncertain unpaid checkout", async () => {
    const client = new QueryClient();
    const keys = [accountKeys.transactions(), accountKeys.accounts(), dashboardKeys.summary(), memberFinanceKeys.all()];
    for (const key of keys) client.setQueryData(key, {});
    await invalidateTelegramAdSaleCheckoutFailure(client, {
      financeSkipped: true,
      placements: [{ channelId: "affected" }],
    });
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  });
});

describe("telegram-ad-sales derived invalidation", () => {
  it("invalidates exactly ordinary sale-derived data", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    await invalidateTelegramAdSalesDerivedQueries({ invalidateQueries } as never, {
      availability: true,
      analytics: true,
    });

    expect(invalidateQueries.mock.calls.map(([request]) => request.queryKey)).toEqual([
      ["telegram-ad-availability"],
      ["telegram-ad-analytics"],
      ["telegram-publication-schedules", "calendar"],
    ]);
  });

  it("marks Finance history and Dashboard stale after placement-date correction without refetching account balances", async () => {
    const client = new QueryClient();
    const history = ["transactions", "overview"] as const;
    const summary = ["dashboard-summary", "month"] as const;
    const accounts = ["accounts", "overview"] as const;
    client.setQueryData(history, { items: [] });
    client.setQueryData(summary, {});
    client.setQueryData(accounts, { items: [] });
    const members = ["member-finance", "summaries"] as const;
    client.setQueryData(members, []);
    await invalidateTelegramAdSalesDerivedQueries(client, { recognition: true });
    expect(client.getQueryState(history)?.isInvalidated).toBe(true);
    expect(client.getQueryState(summary)?.isInvalidated).toBe(true);
    expect(client.getQueryState(accounts)?.isInvalidated).toBe(false);
    expect(client.getQueryState(members)?.isInvalidated).toBe(false);
    await invalidateTelegramAdSalesDerivedQueries(client, { finance: true });
    expect(client.getQueryState(members)?.isInvalidated).toBe(true);
  });

  it("invalidates cached publication calendar events only for placement changes", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    await invalidateTelegramAdSalesDerivedQueries({ invalidateQueries } as never, {
      publicationCalendar: true,
    });

    expect(invalidateQueries.mock.calls.map(([request]) => request.queryKey)).toEqual([
      ["telegram-publication-schedules", "calendar"],
    ]);
  });

  it("leaves publication schedule lists fresh while invalidating saved calendar ranges", async () => {
    const client = new QueryClient();
    const calendarKey = telegramPublicationScheduleKeys.calendar(
      "plan-1",
      { from: "2026-10-01T00:00:00.000Z", to: "2026-11-01T00:00:00.000Z" },
    );
    const schedulesKey = telegramPublicationScheduleKeys.lists("Europe/Warsaw");
    client.setQueryData(calendarKey, { events: [] });
    client.setQueryData(schedulesKey, [{ id: "plan-1" }]);

    await invalidateTelegramAdSalesDerivedQueries(client, {
      publicationCalendar: true,
    });

    expect(client.getQueryState(calendarKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(schedulesKey)?.isInvalidated).toBe(false);
  });

  it("adds finance, dashboard, channel and CRM effects only when requested", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    await invalidateTelegramAdSalesDerivedQueries({ invalidateQueries } as never, {
      finance: true,
      dashboard: true,
      managedPosts: true,
      channelSummaries: true,
      crmContacts: true,
      channelIds: ["channel-1", "channel-1"],
    });

    expect(invalidateQueries.mock.calls.map(([request]) => request.queryKey)).toEqual([
      ["dashboard-summary"],
      ["transactions"],
      ["accounts"],
      ["member-finance"],
      ["telegram-managed-posts-calendar", "channel-1"],
      ["telegram-managed-posts", "channel-1", "list"],
      ["telegram-publication-schedules", "occurrences"],
      ["telegram-publication-schedules", "occurrences-by-channels"],
      ["telegram-channels", "list"],
      ["telegram-channels", "lifecycle-list"],
      ["telegram-channel-networks"],
      ["telegram-channel-financial-summary", "channel-1"],
      ["telegram-channel-analytics", "channel-1"],
      ["telegram-crm", "contacts", "list"],
    ]);
  });

  it("invalidates mock channel and network cards after an ad sale changes", async () => {
    const client = new QueryClient();
    const channelCardsKey = [
      ...telegramChannelKeys.lifecycleList("active", false),
      "content-horizon-v2",
    ] as const;
    client.setQueryData(channelCardsKey, {
      items: [{ id: "channel-1", earned: 100 }],
    });
    client.setQueryData(networkKeys.list(), [
      { id: "network-1", earned: 100 },
    ]);

    await invalidateTelegramAdSalesDerivedQueries(client, {
      channelSummaries: true,
      channelIds: ["channel-1"],
    });

    expect(client.getQueryState(channelCardsKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(networkKeys.list())?.isInvalidated).toBe(true);
  });
});


describe("CRM purchase projections after existing Deals mutations", () => {
  it("invalidates a client's panel only once when several deals are paid together", async () => {
    const client = new QueryClient();
    const key = ["telegram-crm", "purchases", "linked-client"] as const;
    client.setQueryData(key, { pages: [{ items: [{ id: "sale-1" }, { id: "sale-2" }] }], pageParams: [null] });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await invalidateCrmPurchasesForSales(client, ["sale-1", "sale-2"]);
    expect(invalidate.mock.calls.filter(([options]) => JSON.stringify(options?.queryKey) === JSON.stringify(key))).toHaveLength(1);
  });
  it("invalidates a collapsed client's count when a sale is deleted from a cached list", () => {
    const client = new QueryClient();
    const contactKey = ["telegram-crm", "contacts", "detail", "linked-client"] as const;
    client.setQueryData(contactKey, { counts: { deals: 1 } });
    client.setQueryData(telegramAdSalesKeys.list(), page([sale("deleted-sale", "DRAFT", "linked-client")], 1));
    reconcileTelegramAdSaleCache(client, { type: "delete", saleId: "deleted-sale" });
    expect(client.getQueryState(contactKey)?.isInvalidated).toBe(true);
  });
  it("invalidates only the changed sale's old/new clients and retains unrelated catalog/history caches", () => {
    const client = new QueryClient();
    const key = (id: string) => ["telegram-crm", "purchases", id] as const;
    for (const id of ["previous-client", "next-client", "unrelated-client"]) {
      client.setQueryData(key(id), { pages: [{ items: [], summary: null }], pageParams: [null] });
      client.setQueryData(["telegram-crm", "contacts", "detail", id], { counts: { deals: 1 } });
    }
    client.setQueryData(["telegram-crm", "package-sales-context"], { products: [] });
    client.setQueryData(telegramAdSalesKeys.detail("edited-sale"), sale("edited-sale", "CONFIRMED", "previous-client"));
    reconcileTelegramAdSaleCache(client, { type: "update", sale: sale("edited-sale", "CONFIRMED", "next-client") });
    expect(client.getQueryState(key("previous-client"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(key("next-client"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(key("unrelated-client"))?.isInvalidated).toBe(false);
    expect(client.getQueryState(["telegram-crm", "contacts", "detail", "previous-client"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["telegram-crm", "contacts", "detail", "next-client"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["telegram-crm", "contacts", "detail", "unrelated-client"])?.isInvalidated).toBe(false);
    expect(client.getQueryState(["telegram-crm", "package-sales-context"])?.isInvalidated).toBe(false);
  });
  it("marks cached CRM purchase totals stale after a payment/placement refresh even if sale detail was evicted", async () => {
    const client = new QueryClient();
    const key = ["telegram-crm", "purchases", "linked-client"] as const;
    client.setQueryData(key, { pages: [{ items: [{ id: "paid-sale" }], summary: { receivedByCurrency: [{ currency: "USD", amount: "10" }] } }], pageParams: [null] });
    await invalidateTelegramAdSaleReads(client, { saleId: "paid-sale" });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryData(key)).toMatchObject({ pages: [{ summary: { receivedByCurrency: [{ currency: "USD", amount: "10" }] } }] });
  });
  it("invalidates the linked purchase summary before deleting a deal cache", () => {
    const client = new QueryClient();
    const key = ["telegram-crm", "purchases", "linked-client"] as const;
    client.setQueryData(key, { pages: [{ items: [] }], pageParams: [null] });
    client.setQueryData(telegramAdSalesKeys.detail("deleted-sale"), sale("deleted-sale", "DRAFT", "linked-client"));
    reconcileTelegramAdSaleCache(client, { type: "delete", saleId: "deleted-sale" });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryData(telegramAdSalesKeys.detail("deleted-sale"))).toBeUndefined();
  });
});
