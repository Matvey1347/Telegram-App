import { QueryClient } from "@tanstack/react-query";
import type { WorkspaceJob } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import enCommon from "@/i18n/locales/en/common";
import ruCommon from "@/i18n/locales/ru/common";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import {
  accountKeys,
  dashboardKeys,
  memberFinanceKeys,
  networkKeys,
  telegramAdSalesKeys as channelAdSaleKeys,
  telegramChannelKeys,
  telegramPostKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { workspaceJobKinds } from "./workspace-job-kinds";

describe("workspaceJobKinds", () => {
  // A job toast is shown on any page, so its title is in the catalog that is
  // always loaded.
  it("names every registered kind in the common catalog of both languages", () => {
    const kinds = Object.values(workspaceJobKinds);
    expect(kinds.length).toBeGreaterThan(0);
    for (const { title } of kinds) {
      expect(ruCommon[title as keyof typeof ruCommon]).toBeTruthy();
      expect(enCommon[title as keyof typeof enCommon]).toBeTruthy();
    }
  });

  it.each([
    "cross_promotion.reschedule",
    "cross_promotion.reschedule_publish_now",
    "cross_promotion.remove",
  ] as const)("refreshes after %s what a scheduled promotion refreshes", (kind) => {
    const keys = workspaceJobKinds[kind]?.refresh({} as WorkspaceJob) ?? [];
    expect(keys).toEqual(
      workspaceJobKinds["cross_promotion.schedule"]?.refresh({} as WorkspaceJob),
    );
    expect(keys).toContainEqual(crossPromotionPlanKeys.all);
  });

  it("refreshes the accounts and every list of channels after channels of an account were added", () => {
    const keys = workspaceJobKinds["channels.import_account"]?.refresh({} as WorkspaceJob);
    expect(keys).toEqual(
      expect.arrayContaining([
        telegramChannelKeys.sourceChannels(),
        telegramChannelKeys.lists(),
        telegramChannelKeys.cardLists(),
        telegramChannelKeys.selects(),
        networkKeys.list(),
      ]),
    );
  });

  it("refreshes after the posts of a sale its deal, the posts and the calendars, and no other deal", async () => {
    const client = new QueryClient();
    const changed = [
      telegramAdSalesKeys.list(),
      telegramAdSalesKeys.detail("sale-1", "UAH"),
      telegramPostKeys.managedList("c1", {}),
      telegramPostKeys.managedCalendar("c1"),
      telegramPublicationScheduleKeys.calendarRoot(),
      telegramCrmKeys.purchases("client", "UAH"),
    ];
    const untouched = [telegramAdSalesKeys.detail("sale-2"), telegramAdSalesKeys.drafts()];
    for (const key of [...changed, ...untouched]) client.setQueryData(key, []);
    const job = { subject: { type: "TELEGRAM_AD_SALE", id: "sale-1", title: "" } } as WorkspaceJob;
    for (const queryKey of workspaceJobKinds["ad_sale.checkout"]?.refresh(job) ?? []) await client.invalidateQueries({ queryKey });
    const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(changed.map(stale)).toEqual(changed.map(() => true));
    expect(untouched.map(stale)).toEqual(untouched.map(() => false));
  });

  it("refreshes the income a cancelled publication no longer brings, which a scheduled one leaves alone", async () => {
    const money = [
      dashboardKeys.summary(),
      accountKeys.transactions(),
      networkKeys.list(),
      telegramChannelKeys.financialSummary("c1", "UAH"),
      telegramChannelKeys.analytics("c1"),
      telegramCrmKeys.contactLists(),
      telegramCrmKeys.analytics("UAH"),
      channelAdSaleKeys.campaignTracking("sale-1", "w1"),
    ];
    const deal = [telegramAdSalesKeys.list(), telegramAdSalesKeys.detail("sale-1", "UAH"), telegramPostKeys.managedList("c1", {}), telegramCrmKeys.purchases("client", "UAH")];
    const untouched = [telegramAdSalesKeys.detail("sale-2"), channelAdSaleKeys.campaignTracking("sale-2", "w1"), telegramChannelKeys.audience("c1")];
    const job = { subject: { type: "TELEGRAM_AD_SALE", id: "sale-1", title: "" } } as WorkspaceJob;
    const staleAfter = async (kind: "ad_sale.cancel_publications" | "ad_sale.checkout") => {
      const client = new QueryClient();
      for (const key of [...money, ...deal, ...untouched]) client.setQueryData(key, []);
      for (const queryKey of workspaceJobKinds[kind]?.refresh(job) ?? []) await client.invalidateQueries({ queryKey });
      return (keys: (readonly unknown[])[]) => keys.map((key) => client.getQueryState(key)?.isInvalidated);
    };
    const cancelled = await staleAfter("ad_sale.cancel_publications");
    expect(cancelled([...money, ...deal])).toEqual([...money, ...deal].map(() => true));
    expect(cancelled(untouched)).toEqual(untouched.map(() => false));
    expect((await staleAfter("ad_sale.checkout"))(money)).toEqual(money.map(() => false));
  });

  it("refreshes after an edit of a deal its posts, its money and the balances of its accounts", async () => {
    const changed = [telegramAdSalesKeys.detail("sale-1", "UAH"), telegramPostKeys.managedList("c1", {}), dashboardKeys.summary(), accountKeys.transactions(), accountKeys.accounts(), memberFinanceKeys.all(), telegramCrmKeys.contactDetail("old-client"), telegramCrmKeys.contactDetail("new-client")];
    const client = new QueryClient();
    for (const key of changed) client.setQueryData(key, []);
    const job = { subject: { type: "TELEGRAM_AD_SALE", id: "sale-1", title: "" } } as WorkspaceJob;
    for (const queryKey of workspaceJobKinds["ad_sale.edit"]?.refresh(job) ?? []) await client.invalidateQueries({ queryKey });
    expect(changed.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(changed.map(() => true));
  });

  it("refreshes the lists and calendars of the channel whose posts were planned", async () => {
    const changed = [telegramPostKeys.managedList("c1", {}), telegramPostKeys.managedCalendar("c1"), telegramPostKeys.postGroups("c1"), telegramPostKeys.linkTargets("c1"), telegramPublicationScheduleKeys.calendarRoot()];
    const untouched = [telegramPostKeys.managedList("c2", {}), telegramPostKeys.postGroups("c2")];
    const client = new QueryClient();
    for (const key of [...changed, ...untouched]) client.setQueryData(key, []);
    const job = { subject: { type: "TELEGRAM_CHANNEL", id: "c1", title: "" } } as WorkspaceJob;
    for (const queryKey of workspaceJobKinds["posts.schedule_batch"]?.refresh(job) ?? []) await client.invalidateQueries({ queryKey });
    const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(changed.map(stale)).toEqual(changed.map(() => true));
    expect(untouched.map(stale)).toEqual(untouched.map(() => false));
  });

  it("refreshes what a scheduled mutual promotion changes: plans, channels and the calendar", async () => {
    const client = new QueryClient();
    const changed = [
      crossPromotionPlanKeys.combined,
      crossPromotionPlanKeys.list("DIRECT_MUTUAL"),
      telegramChannelKeys.lists(),
      telegramChannelKeys.cardLists(),
      telegramChannelKeys.trafficAttributions(),
      telegramPublicationScheduleKeys.calendarRoot(),
    ];
    const untouched = [["promos"], telegramChannelKeys.select()];
    for (const key of [...changed, ...untouched]) client.setQueryData(key, []);

    const keys =
      workspaceJobKinds["cross_promotion.schedule"]?.refresh(
        {} as WorkspaceJob,
      ) ?? [];
    await Promise.all(
      keys.map((queryKey) => client.invalidateQueries({ queryKey })),
    );

    const stale = (key: readonly unknown[]) =>
      client.getQueryState(key)?.isInvalidated;
    expect(changed.map(stale)).toEqual(changed.map(() => true));
    expect(untouched.map(stale)).toEqual(untouched.map(() => false));
  });
});
