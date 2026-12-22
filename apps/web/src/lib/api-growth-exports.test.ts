import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as publicApi from "./api";
import { api } from "./http/api-client";

vi.mock("./http/production-confirmation", () => ({
  productionActionHeaders: async () => undefined,
}));

const GROWTH_EXPORTS = [
  "promosApi",
  "adCampaignsApi",
  "telegramSyncApi",
  "adHypothesesApi",
  "telegramAdSalesApi",
] as const;

describe("api.ts growth public surface", () => {
  const original = api.defaults.adapter;
  afterEach(() => {
    api.defaults.adapter = original;
  });

  it.each(GROWTH_EXPORTS)("keeps the %s export", (name) => {
    expect((publicApi as Record<string, unknown>)[name]).toBeDefined();
  });

  it("sends promosApi requests through the shared client", async () => {
    const urls: string[] = [];
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      urls.push(String(config.url));
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };
    await publicApi.promosApi.get("p1");
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("p1");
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
    await expect(publicApi.promosApi.get("p1")).rejects.toBeTruthy();
  });
});
