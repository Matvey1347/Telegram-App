import type { AxiosInstance } from "axios";
import { describe, expect, it, vi } from "vitest";
import { createTelegramChannelsApi } from "./telegram-channels-api";

describe("telegramChannelsApi.syncWorkspaceChannelsJob", () => {
  it("starts one job with the complete selected scope and its key", async () => {
    const admission = { job: { id: "job-1" }, replayed: false };
    const post = vi.fn().mockResolvedValue({ data: admission });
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
    const selection = {
      syncIncludePublicInfo: true,
      syncIncludeInviteLinks: false,
      syncIncludeHistoricalPosts: false,
      syncIncludePostMetrics: true,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: true,
      syncIncludeManagedPosts: true,
      syncIncludeAudienceSnapshot: true,
    };

    await expect(
      client.syncWorkspaceChannelsJob(selection, "key-1"),
    ).resolves.toBe(admission);
    expect(post).toHaveBeenCalledWith(
      "/telegram-sync/workspace-channels/jobs",
      { selection },
      { headers: { "Idempotency-Key": "key-1" } },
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

describe("telegramChannelsApi.applyUnifiedImportJob", () => {
  it("hands over the manifest with the hash produced by preview", async () => {
    const admission = { job: { id: "job-1" }, replayed: false };
    const post = vi.fn().mockResolvedValue({ data: admission });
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
    const manifest = { version: 1 as const, groups: [] };

    await expect(
      client.applyUnifiedImportJob("channel-1", manifest, "hash-1", "key-1"),
    ).resolves.toBe(admission);
    expect(post).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/unified-import/jobs",
      manifest,
      {
        headers: { "X-Manifest-Hash": "hash-1", "Idempotency-Key": "key-1" },
      },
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
