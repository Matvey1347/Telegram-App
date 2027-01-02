import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/http/api-client";
import { crmChatActionsApi } from "./crm-chat-actions-api";

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: async () => undefined,
}));

const originalAdapter = api.defaults.adapter;
afterEach(() => {
  api.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

it.each([true, false])(
  "sends the embedded marker only when framed: %s",
  async (framed) => {
    if (framed) vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
    let marker: unknown;
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      marker = config.headers.get("X-Embedded-Session") ?? null;
      return {
        data: {},
        status: 204,
        statusText: "No Content",
        headers: {},
        config,
      };
    };
    await crmChatActionsApi.openVideo(
      "chat",
      "message",
      new AbortController().signal,
    );
    expect(marker).toBe(framed ? "1" : null);
  },
);
