import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StartCrossPromotionDirectOperation } from "@telegram-system/shared";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { api } from "@/lib/http/api-client";
import { crossPromotionDirectOperationsApi as direct } from "./cross-promotion-direct-operations-api";

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: vi.fn().mockResolvedValue(undefined),
}));

const defaultAdapter = api.defaults.adapter;
const path = "/cross-promotion-plans/direct-operations";
const workspaceKey = "selected-workspace-id";
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const command: StartCrossPromotionDirectOperation = {
  clientCommandId: "cc824e8a-aaa3-439a-8fb1-640a4861b958",
  plan: {
    kind: "DIRECT_MUTUAL",
    title: "Test placement",
    publisherChannelIds: ["channel-1", "channel-2"],
    partnerChannelIds: [],
    targets: [],
    publicationPost: {
      title: "Test placement",
      text: "Post",
      imageUrls: [],
      buttonRows: [],
      publisherPlacements: [
        {
          telegramChannelId: "channel-1",
          scheduledAt: "2030-01-08T09:17:00.000Z",
        },
        {
          telegramChannelId: "channel-2",
          scheduledAt: "2030-01-09T14:43:00.000Z",
        },
      ],
    },
    scheduledAt: "2030-01-08T09:17:00.000Z",
  },
};

function signIn(actorId: string) {
  const claims = btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "");
  setAccessToken(`fixture.${claims}.unsigned`);
}

describe("Direct VP scope-bound transport", () => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    config,
    data: {},
    headers: {},
    status: config.method === "post" && config.url === path ? 202 : 200,
    statusText: "OK",
  }));
  beforeEach(() => {
    adapter.mockClear();
    api.defaults.adapter = adapter;
    localStorage.setItem(workspaceKey, scope.workspaceId);
    signIn(scope.actorId);
  });
  afterEach(() => {
    api.defaults.adapter = defaultAdapter;
    localStorage.removeItem(workspaceKey);
    clearAccessToken();
  });

  it("uses the dedicated admission and read-only reconciliation routes", async () => {
    await direct.start(scope, command);
    await direct.history(scope);
    await direct.detail(scope, "operation/1");
    await direct.check(scope, "operation/1");
    const [post, history, detail, check] = adapter.mock.calls.map(
      ([config]) => config,
    );
    expect(post).toMatchObject({ method: "post", url: path });
    expect(JSON.parse(post.data)).toEqual(command);
    expect(history).toMatchObject({ method: "get", url: path });
    expect(detail).toMatchObject({
      method: "get",
      url: `${path}/operation%2F1`,
    });
    expect(check).toMatchObject({
      method: "post",
      url: `${path}/operation%2F1/check`,
    });
    expect(check.data).toBeUndefined();
    for (const config of [history, detail]) {
      expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
    }
    for (const config of [post, history, detail, check]) {
      expect(config.headers.get("X-Workspace-Id")).toBe(scope.workspaceId);
    }
  });

  it("rejects a stale actor in the same workspace and an old workspace scope", async () => {
    const admission = direct.start(scope, command);
    signIn("actor-2");
    await expect(admission).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(direct.check(scope, "operation-1")).rejects.toMatchObject({
      code: "ERR_CANCELED",
    });
    signIn(scope.actorId);
    localStorage.setItem(workspaceKey, "workspace-2");
    await expect(direct.detail(scope, "operation-1")).rejects.toMatchObject({
      code: "ERR_CANCELED",
    });
    expect(adapter).not.toHaveBeenCalled();
  });
});
