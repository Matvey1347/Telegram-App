import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { QUERY_PERSIST_STORAGE_KEY } from "@/providers/query-provider";
import { setDraftUser, workspaceModalDraftStorageKey } from "@/lib/workspace-modal-drafts";
import { api } from "./api-client";

vi.mock("./production-confirmation", () => ({ productionActionHeaders: async () => undefined }));
const original = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = original; localStorage.clear(); setDraftUser(undefined); });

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
  const { markSession } = await import("../features/identity/auth");
  markSession("active");
  gated.setItem("k", "v");
  expect(localStorage.getItem("k")).toBe("v");
});

it("uses cookies for login and session reads without retaining a JWT", async () => {
  localStorage.setItem("telegram_system_access_token", "obsolete");
  const requests: InternalAxiosRequestConfig[] = [];
  api.defaults.adapter = async (config) => {
    requests.push(config);
    const data = config.url === "/auth/login" ? { accessToken: "fixture" } : { user: { id: "alice" } };
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
  await api.post("/auth/login", {});
  expect((await api.get("/auth/me")).data.user.id).toBe("alice");
  expect(requests.every((r) => r.withCredentials && !r.headers.has("Authorization"))).toBe(true);
  expect(localStorage.getItem("telegram_system_access_token")).toBeNull();
  expect(Object.values(localStorage)).not.toContain("fixture");
});

it("keeps modal drafts for the user the server names", async () => {
  let id = "alice";
  api.defaults.adapter = async (config) => ({ data: { user: { id } }, status: 200, statusText: "OK", headers: {}, config });
  await api.get("/auth/me");
  const alice = workspaceModalDraftStorageKey("form", "w");
  id = "bob";
  await api.post("/auth/login", {});
  expect([alice, workspaceModalDraftStorageKey("form", "w")]).toEqual(["form:w:user:alice", "form:w:user:bob"]);
});

it("does not reactivate cache writes when a pending session read finishes after logout", async () => {
  const { markSession, sessionHint } = await import("../features/identity/auth");
  markSession("active");
  api.defaults.adapter = async (config) => {
    markSession("signed-out");
    return { data: { user: { id: "alice" } }, status: 200, statusText: "OK", headers: {}, config };
  };
  await api.get("/auth/me");
  expect(sessionHint()).toBe("signed-out");
});
