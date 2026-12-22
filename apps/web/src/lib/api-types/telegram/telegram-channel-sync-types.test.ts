import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  TelegramChannelSyncNowPayload,
  TelegramChannelSyncSelection,
  TelegramSyncResult,
} from "./telegram-channels";
import type { SyncOperationResult } from "../core";

describe("telegram channel sync types (public exports via telegram-channels)", () => {
  it("keeps TelegramSyncResult extending SyncOperationResult with nullable sub-results", () => {
    expectTypeOf<TelegramSyncResult>().toMatchTypeOf<SyncOperationResult>();
    expectTypeOf<TelegramSyncResult["managedPostsSync"]>().toEqualTypeOf<
      Record<string, unknown> | null | undefined
    >();
    expectTypeOf<TelegramSyncResult["audienceSnapshot"]>().toEqualTypeOf<
      Record<string, unknown> | null | undefined
    >();
    expectTypeOf<TelegramSyncResult["publicInfo"]>().toEqualTypeOf<
      Record<string, unknown> | undefined
    >();
  });

  it("keeps the sync selection flags required booleans", () => {
    const selection: TelegramChannelSyncSelection = {
      syncIncludePublicInfo: true,
      syncIncludeInviteLinks: false,
      syncIncludeHistoricalPosts: true,
      syncIncludePostMetrics: false,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: true,
      syncIncludeManagedPosts: false,
      syncIncludeAudienceSnapshot: true,
    };
    expect(Object.keys(selection)).toHaveLength(8);
    expectTypeOf<TelegramChannelSyncSelection["syncIncludePublicInfo"]>().toEqualTypeOf<boolean>();
  });

  it("keeps the sync-now payload partial over the selection", () => {
    const payload: TelegramChannelSyncNowPayload = { saveSelection: true, postLimit: 10 };
    expect(payload.postLimit).toBe(10);
    expectTypeOf<TelegramChannelSyncNowPayload["syncIncludeInviteLinks"]>().toEqualTypeOf<
      boolean | undefined
    >();
  });

  it("accepts a full sync result fixture with nullable and omitted sub-results", () => {
    const base = {} as SyncOperationResult;
    const full: TelegramSyncResult = {
      ...base,
      publicInfo: { title: "x" },
      historical: { imported: 1 },
      postsMetricsSync: { updated: 2 },
      olderPostsBackfill: { fetched: 3 },
      channelStatsSync: { ok: true },
      managedPostsSync: null,
      audienceSnapshot: null,
    };
    const minimal: TelegramSyncResult = { ...base };
    expect(full.managedPostsSync).toBeNull();
    expect(full.audienceSnapshot).toBeNull();
    expect(minimal.publicInfo).toBeUndefined();
  });
});
