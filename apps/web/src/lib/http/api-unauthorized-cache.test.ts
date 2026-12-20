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
