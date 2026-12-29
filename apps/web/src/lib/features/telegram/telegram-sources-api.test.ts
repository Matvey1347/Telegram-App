import { describe, expect, it, vi } from "vitest";
import type { AxiosInstance } from "axios";
import { createTelegramSourcesApi } from "./telegram-sources-api";

describe("telegramUserAccountsApi.loginWithQr", () => {
  it("uses one streaming POST and forwards its AbortSignal", async () => {
    const streamProgressAction = vi.fn().mockResolvedValue({
      success: true,
      status: "needs_password",
    });
    const api = createTelegramSourcesApi({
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
      streamProgressAction,
    });
    const controller = new AbortController();
    const onProgress = vi.fn();

    await api.telegramUserAccountsApi.loginWithQr(
      "account-1",
      onProgress,
      controller.signal,
    );

    expect(streamProgressAction).toHaveBeenCalledOnce();
    expect(streamProgressAction).toHaveBeenCalledWith(
      "/telegram-user-accounts/account-1/login/qr-stream",
      {},
      onProgress,
      { signal: controller.signal },
    );
  });

  it("adds the channels of an account as a job", async () => {
    const admission = { job: { id: "job-1" }, replayed: false };
    const post = vi.fn().mockResolvedValue({ data: admission });
    const api = createTelegramSourcesApi({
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
      streamProgressAction: vi.fn(),
    });
    const channels = [{ telegramChannelId: "-1001", title: "News" }];

    await expect(
      api.telegramUserAccountsApi.importChannelsJob("account-1", channels, "key"),
    ).resolves.toBe(admission);
    expect(post).toHaveBeenCalledWith(
      "/telegram-user-accounts/account-1/channels/import-jobs",
      { channels },
      { headers: { "Idempotency-Key": "key" } },
    );
  });
});

describe("telegramChannelNetworksApi.listOptions", () => {
  it("uses the compact network options endpoint", async () => {
    const get = vi.fn().mockResolvedValue({ data: [{ id: "network-1" }] });
    const api = createTelegramSourcesApi({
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
      streamProgressAction: vi.fn(),
    });

    await expect(api.telegramChannelNetworksApi.listOptions()).resolves.toEqual(
      [{ id: "network-1" }],
    );
    expect(get).toHaveBeenCalledWith("/telegram-channel-networks/options");
  });
});
