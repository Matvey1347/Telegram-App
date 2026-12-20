import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { QUERY_PERSIST_STORAGE_KEY } from "@/providers/query-provider";
import { api } from "./api-client";

vi.mock("./production-confirmation", () => ({ productionActionHeaders: async () => undefined }));
const original = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = original; localStorage.clear(); });

it("clears the persisted query cache when the API answers 401", async () => {
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const response = { data: {}, status: 401, statusText: "Unauthorized", headers: {}, config };
    throw Object.assign(new Error("unauthorized"), { isAxiosError: true, config, response });
  };
  localStorage.setItem(QUERY_PERSIST_STORAGE_KEY, "{\"cached\":true}");
  await expect(api.get("/auth/me")).rejects.toBeTruthy();
  expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).toBeNull();
});

it("does not re-persist the cache once the session is gone", async () => {
  const { sessionGatedStorage } = await import("@/providers/query-provider");
  const gated = sessionGatedStorage(localStorage);
  gated.setItem("k", "v");
  expect(localStorage.getItem("k")).toBeNull();
  localStorage.setItem("telegram_system_access_token", "t");
  gated.setItem("k", "v");
  expect(localStorage.getItem("k")).toBe("v");
});
