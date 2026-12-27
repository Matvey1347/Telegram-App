import type { AxiosInstance } from "axios";
import { describe, expect, it, vi } from "vitest";
import { createTelegramChannelsApi } from "./telegram-channels-api";

describe("telegramChannelsApi.syncWorkspaceChannels", () => {
  it("runs one workspace request with the complete selected scope", async () => {
    const post = vi.fn().mockResolvedValue({
      data: {
        workspaceName: "Workspace",
        total: 100,
        successful: 99,
        failed: 1,
        skipped: 0,
        durationMs: 1200,
        summary: "Synced 99/100 channels, 1 failed.",
        failures: [],
      },
    });
    const quietMutationConfig = { headers: { "x-feedback": "quiet" } };
    const client = createTelegramChannelsApi({
      api: { post } as unknown as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction: vi.fn(),
      silentFeedbackConfig: {},
      quietMutationConfig,
    });
    const selection = {
      syncIncludePublicInfo: true,
      syncIncludeInviteLinks: false,
      syncIncludeHistoricalPosts: true,
      syncIncludePostMetrics: true,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: true,
      syncIncludeManagedPosts: true,
      syncIncludeAudienceSnapshot: true,
    };

    const result = await client.syncWorkspaceChannels(selection);

    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(
      "/telegram-sync/workspace-channels/run",
      { selection },
      quietMutationConfig,
    );
    expect(result.total).toBe(100);
  });

  it("streams workspace channel and step progress", async () => {
    const streamProgressAction = vi.fn().mockResolvedValue({ total: 25 });
    const client = createTelegramChannelsApi({
      api: {} as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });
    const selection = {
      syncIncludePublicInfo: false,
      syncIncludeInviteLinks: true,
      syncIncludeHistoricalPosts: false,
      syncIncludePostMetrics: false,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: false,
      syncIncludeManagedPosts: false,
      syncIncludeAudienceSnapshot: false,
    };
    const onProgress = vi.fn();

    await client.syncWorkspaceChannelsWithProgress(selection, onProgress);

    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-sync/workspace-channels/run-stream",
      { selection },
      onProgress,
    );
  });
});

describe("telegramChannelsApi.scheduleManagedPost", () => {
  it("keeps Telegram media scheduling alive through the streamed response", async () => {
    const streamProgressAction = vi.fn().mockResolvedValue({ id: "post-1" });
    const client = createTelegramChannelsApi({
      api: {} as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });

    await client.scheduleManagedPost(
      "channel-1",
      "post-1",
      "2026-11-17T07:10:00.000Z",
      "IMAGES_THEN_TEXT",
      true,
      "slot-1",
    );

    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/managed-posts/post-1/schedule-stream",
      {
        scheduledAt: "2026-11-17T07:10:00.000Z",
        longTextMode: "IMAGES_THEN_TEXT",
        publicationSlotId: "slot-1",
      },
      expect.any(Function),
    );
  });
});

describe("telegramChannelsApi.publishManagedPost", () => {
  it("keeps Telegram publication alive through the streamed response", async () => {
    const streamProgressAction = vi.fn().mockResolvedValue({ id: "post-1" });
    const client = createTelegramChannelsApi({
      api: {} as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });
    const onProgress = vi.fn();

    await client.publishManagedPost(
      "channel-1",
      "post-1",
      "IMAGES_THEN_TEXT",
      true,
      onProgress,
    );

    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/managed-posts/post-1/publish-stream",
      { longTextMode: "IMAGES_THEN_TEXT" },
      onProgress,
    );
  });
});

describe("telegramChannelsApi.rescheduleChannelScheduledPosts", () => {
  it("loads the stable ordinary-post plan and streams only the requested batch", async () => {
    const get = vi.fn().mockResolvedValue({
      data: { channelId: "channel-1", postIds: ["post-1", "post-2"] },
    });
    const streamProgressAction = vi.fn().mockResolvedValue({
      action: "RESCHEDULE_CHANNEL_SCHEDULED_POSTS",
      channelId: "channel-1",
      rescheduledCount: 2,
      returnedToDraftCount: 0,
      alreadyPublishedCount: 0,
      locallyScheduledCount: 0,
      failedCount: 0,
      failedPostIds: [],
    });
    const client = createTelegramChannelsApi({
      api: { get } as unknown as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });
    const onProgress = vi.fn();

    await expect(
      client.listChannelRescheduleCandidates("channel-1"),
    ).resolves.toEqual({
      channelId: "channel-1",
      postIds: ["post-1", "post-2"],
    });
    await client.rescheduleChannelScheduledPosts(
      "channel-1",
      ["post-1", "post-2"],
      onProgress,
    );

    expect(get).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/reschedule-managed-posts-plan",
    );
    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/managed-posts/reschedule-all-stream",
      { postIds: ["post-1", "post-2"] },
      onProgress,
      undefined,
    );
  });
});

describe("telegramChannelsApi.createInviteLink", () => {
  it("keeps the real Telegram creation request visible with loading feedback", async () => {
    const post = vi.fn().mockResolvedValue({
      data: { id: "link-1", url: "https://t.me/+new" },
    });
    const client = createTelegramChannelsApi({
      api: { post } as unknown as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction: vi.fn(),
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });

    await client.createInviteLink("channel-1", {
      title: "Campaign link",
      requestNeeded: true,
    });

    expect(post).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/invite-links/create",
      { title: "Campaign link", requestNeeded: true },
      expect.objectContaining({
        feedback: expect.objectContaining({
          loadingMessage: "Creating the invite link in Telegram…",
        }),
      }),
    );
  });
});

describe("telegramChannelsApi.applyUnifiedImportWithProgress", () => {
  it("streams the manifest with the hash produced by preview", async () => {
    const result = {
      manifestHash: "hash-1",
      manifest: { version: 1 as const },
      sections: [],
    };
    const streamProgressAction = vi.fn().mockResolvedValue(result);
    const client = createTelegramChannelsApi({
      api: {} as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });
    const manifest = { version: 1 as const, groups: [] };
    const onProgress = vi.fn();

    await expect(
      client.applyUnifiedImportWithProgress(
        "channel-1",
        manifest,
        "hash-1",
        onProgress,
      ),
    ).resolves.toBe(result);
    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/unified-import/apply-stream",
      manifest,
      onProgress,
      { headers: { "X-Manifest-Hash": "hash-1" } },
    );
  });
});

describe("telegramChannelsApi.importBatchWithProgress", () => {
  it("uses one stream request for every pasted channel reference", async () => {
    const result = { channels: [{ id: "channel-1" }], failures: [] };
    const streamProgressAction = vi.fn().mockResolvedValue(result);
    const client = createTelegramChannelsApi({
      api: {} as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction,
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });
    const onProgress = vi.fn();

    await expect(
      client.importBatchWithProgress(
        ["https://t.me/one", "https://t.me/+two"],
        onProgress,
      ),
    ).resolves.toBe(result);
    expect(streamProgressAction).toHaveBeenCalledOnce();
    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-channels/import-batch-stream",
      { inputs: ["https://t.me/one", "https://t.me/+two"] },
      onProgress,
    );
  });
});

describe("telegramChannelsApi workspace custom emoji packs", () => {
  it("uses workspace endpoints without channel targeting", async () => {
    const get = vi.fn().mockResolvedValue({ data: { packs: [] } });
    const post = vi.fn().mockResolvedValue({ data: { packs: [] } });
    const remove = vi.fn().mockResolvedValue({ data: { packs: [] } });
    const client = createTelegramChannelsApi({
      api: { get, post, delete: remove } as unknown as AxiosInstance,
      crud: vi.fn(() => ({
        list: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
      })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction: vi.fn(),
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });

    await client.customEmojiPacks();
    await client.importCustomEmojiPack({
      source: "https://t.me/addemoji/team",
    });
    await client.detachCustomEmojiPack("pack_1");

    expect(get).toHaveBeenCalledWith("/telegram-custom-emoji-packs");
    expect(post).toHaveBeenCalledWith("/telegram-custom-emoji-packs/import", {
      source: "https://t.me/addemoji/team",
    });
    expect(remove).toHaveBeenCalledWith("/telegram-custom-emoji-packs/pack_1");
  });
});

describe("telegramChannelsApi.deleteUnpublishedManagedPost", () => {
  it("uses its own address, so an API that does not know it cannot delete the post", async () => {
    const remove = vi.fn().mockResolvedValue({ data: { id: "p1" } });
    const client = createTelegramChannelsApi({
      api: { delete: remove } as unknown as AxiosInstance,
      crud: vi.fn(() => ({ list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() })),
      getPaginated: vi.fn(),
      getAllPaginatedItems: vi.fn(),
      streamBulkAction: vi.fn(),
      streamProgressAction: vi.fn(),
      silentFeedbackConfig: {},
      quietMutationConfig: {},
    });

    await client.deleteUnpublishedManagedPost("c1", "p1");

    expect(remove).toHaveBeenCalledExactlyOnceWith("/telegram-channels/c1/managed-posts/p1/unpublished");
  });
});
