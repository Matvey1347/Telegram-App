import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as publicApi from "./api";
import { api } from "./http/api-client";

vi.mock("./http/production-confirmation", () => ({
  productionActionHeaders: async () => undefined,
}));

const TELEGRAM_EXPORTS = [
  "telegramChannelsApi",
  "telegramPublicationSchedulesApi",
  "telegramContentHypothesesApi",
  "telegramSystemBotApi",
  "telegramChannelNetworksApi",
  "telegramUserAccountsApi",
  "telegramBotsApi",
  "syncTelegramChannelNow",
  "syncTelegramChannelNowWithProgress",
  "syncTelegramChannelHistorical",
  "syncTelegramChannelDeep",
  "syncTelegramChannelPostMetrics",
  "getTelegramChannelAnalytics",
  "getTelegramChannelPosts",
  "getAllTelegramChannelPosts",
  "getTelegramChannelInviteLinks",
  "getTelegramChannelInviteLinksForSelect",
  "getTelegramChannelInitialInviteLink",
  "getAllTelegramChannelInviteLinks",
  "getTelegramChannelInviteLinkHistory",
  "getTelegramChannelPromos",
] as const;

describe("api.ts telegram public surface", () => {
  const original = api.defaults.adapter;
  afterEach(() => {
    api.defaults.adapter = original;
  });

  it.each(TELEGRAM_EXPORTS)("keeps the %s export", (name) => {
    expect((publicApi as Record<string, unknown>)[name]).toBeDefined();
  });

  it("sends telegramChannelsApi requests through the shared client", async () => {
    const urls: string[] = [];
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      urls.push(String(config.url));
      return { data: [], status: 200, statusText: "OK", headers: {}, config };
    };
    await publicApi.telegramChannelsApi.get("c1");
    expect(urls).toEqual(["/telegram-channels/c1"]);
  });

  it("propagates request errors from the shared client", async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      Promise.reject(
        Object.assign(new Error("fail"), {
          config,
          isAxiosError: true,
          response: { status: 500, data: { message: "Nope" }, config },
        }),
      );
    await expect(publicApi.telegramChannelsApi.get("c1")).rejects.toBeTruthy();
  });
});
