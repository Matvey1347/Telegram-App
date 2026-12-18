import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api-client";

vi.mock("./production-confirmation", () => ({ productionActionHeaders: async () => undefined }));
const original = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = original; localStorage.removeItem("selected-workspace-id"); });

it("uses the operation's workspace even when the selected workspace changes", async () => {
  const received: unknown[] = [];
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    received.push(config.headers.get("X-Workspace-Id"));
    return { data: {}, status: 200, statusText: "OK", headers: {}, config };
  };
  localStorage.setItem("selected-workspace-id", "workspace-a");
  await api.get("/first", { headers: { "X-Workspace-Id": "workspace-a" } });
  localStorage.setItem("selected-workspace-id", "workspace-b");
  await api.post("/second", {}, { headers: { "X-Workspace-Id": "workspace-a" } });
  expect(received).toEqual(["workspace-a", "workspace-a"]);
});
