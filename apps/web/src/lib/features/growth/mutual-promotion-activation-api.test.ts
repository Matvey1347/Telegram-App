import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { api } from "@/lib/http/api-client";
import { mutualPromotionActivationApi as activation } from "./mutual-promotion-activation-api";

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: vi.fn().mockResolvedValue(undefined),
}));
const adapterBefore = api.defaults.adapter;
const workspaceKey = "selected-workspace-id";
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const command = crypto.randomUUID();
const path = "/mutual-promotion-folders";
function signIn(id: string) {
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: id })).replace(/=+$/, "")}.unsigned`,
  );
}

describe("Folder activation scope-bound transport", () => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    config,
    data: {},
    headers: {},
    status: config.method === "post" ? 202 : 200,
    statusText: "OK",
  }));
  beforeEach(() => {
    adapter.mockClear();
    api.defaults.adapter = adapter;
    localStorage.setItem(workspaceKey, scope.workspaceId);
    signIn(scope.actorId);
  });
  afterEach(() => {
    api.defaults.adapter = adapterBefore;
    localStorage.removeItem(workspaceKey);
    clearAccessToken();
  });
  it("admits a command and reads its own receipt without SSE or response cache", async () => {
    await activation.start(scope, "folder/1", command);
    await activation.history(scope);
    await activation.detail(scope, "operation/1");
    const [post, history, detail] = adapter.mock.calls.map(
      ([config]) => config,
    );
    expect(post).toMatchObject({
      method: "post",
      url: `${path}/folder%2F1/activation-operations`,
    });
    expect(JSON.parse(post.data)).toEqual({ clientCommandId: command });
    expect(history.url).toBe(`${path}/activation-operations`);
    expect(detail.url).toBe(`${path}/activation-operations/operation%2F1`);
    for (const config of [history, detail])
      expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
    for (const config of [post, history, detail])
      expect(config.headers.get("X-Workspace-Id")).toBe(scope.workspaceId);
  });
  it("rejects stale account and workspace on admission and receipt reads", async () => {
    const inflight = activation.start(scope, "folder-1", command);
    signIn("actor-2");
    await expect(inflight).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(activation.history(scope)).rejects.toMatchObject({
      code: "ERR_CANCELED",
    });
    signIn(scope.actorId);
    localStorage.setItem(workspaceKey, "workspace-2");
    await expect(activation.detail(scope, "operation-1")).rejects.toMatchObject(
      { code: "ERR_CANCELED" },
    );
    expect(adapter).not.toHaveBeenCalled();
  });
});
