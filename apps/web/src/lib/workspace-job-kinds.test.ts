import { QueryClient } from "@tanstack/react-query";
import type { WorkspaceJob } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import enCommon from "@/i18n/locales/en/common";
import ruCommon from "@/i18n/locales/ru/common";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import {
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

  it("refreshes after the posts of a sale its deal, the posts and the calendars, and no other deal", async () => {
    const client = new QueryClient();
    const changed = [
      telegramAdSalesKeys.list(),
      telegramAdSalesKeys.detail("sale-1", "UAH"),
      telegramPostKeys.managedList("c1", {}),
      telegramPostKeys.managedCalendar("c1"),
      telegramPublicationScheduleKeys.calendarRoot(),
    ];
    const untouched = [telegramAdSalesKeys.detail("sale-2"), telegramAdSalesKeys.drafts()];
    for (const key of [...changed, ...untouched]) client.setQueryData(key, []);
    const job = { subject: { type: "TELEGRAM_AD_SALE", id: "sale-1", title: "" } } as WorkspaceJob;
    for (const queryKey of workspaceJobKinds["ad_sale.checkout"]?.refresh(job) ?? []) await client.invalidateQueries({ queryKey });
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
