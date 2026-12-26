import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api-client";
import { createTelegramInviteLinkMaintenanceApi } from "../features/telegram/telegram-invite-link-maintenance-api";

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

it("drops a stale selected workspace on 403 and retries once without it", async () => {
  const sent: unknown[] = [];
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const header = config.headers.get("X-Workspace-Id");
    sent.push(header ?? null);
    if (header) {
      const response = { data: { message: "Access denied for this workspace" }, status: 403, statusText: "Forbidden", headers: {}, config };
      throw Object.assign(new Error("denied"), { isAxiosError: true, config, response });
    }
    return { data: { ok: true }, status: 200, statusText: "OK", headers: {}, config };
  };
  localStorage.setItem("selected-workspace-id", "removed-workspace");
  const result = await api.get("/auth/me");
  expect(result.data).toEqual({ ok: true });
  expect(sent).toEqual(["removed-workspace", null]);
  expect(localStorage.getItem("selected-workspace-id")).toBeNull();
});

it("does not retry a 403 forever or when the workspace was set explicitly", async () => {
  let calls = 0;
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    calls += 1;
    const response = { data: { message: "Access denied for this workspace" }, status: 403, statusText: "Forbidden", headers: {}, config };
    throw Object.assign(new Error("denied"), { isAxiosError: true, config, response });
  };
  localStorage.setItem("selected-workspace-id", "workspace-a");
  await expect(api.get("/x", { headers: { "X-Workspace-Id": "workspace-b" } })).rejects.toBeTruthy();
  // Also when it is the selected one: the default workspace's answer would land in the wrong cache.
  await expect(api.get("/x", { headers: { "X-Workspace-Id": "workspace-a" } })).rejects.toBeTruthy();
  expect(calls).toBe(2);
  expect(localStorage.getItem("selected-workspace-id")).toBe("workspace-a");
});

it("does not retry invite creation in a different workspace", async () => {
  let calls = 0;
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    calls += 1;
    const response = { data: { message: "Access denied for this workspace" }, status: 403, statusText: "Forbidden", headers: {}, config };
    throw Object.assign(new Error("denied"), { isAxiosError: true, config, response });
  };
  localStorage.setItem("selected-workspace-id", "removed-workspace");
  await expect(createTelegramInviteLinkMaintenanceApi(api, {}).createInviteLink("channel-1", { title: "A", requestNeeded: true })).rejects.toBeTruthy();
  expect(calls).toBe(1);
  expect(localStorage.getItem("selected-workspace-id")).toBe("removed-workspace");
});
