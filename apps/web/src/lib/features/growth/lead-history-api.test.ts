import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { api } from "@/lib/http/api-client";
import { productionActionHeaders } from "@/lib/http/production-confirmation";
import { leadDiscoveryApi } from "./lead-discovery-api";

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: vi.fn().mockResolvedValue(undefined),
}));

const scope = { workspaceId: "workspace-one", actorId: "actor-one" };
const workspaceKey = "selected-workspace-id";
const adapterBefore = api.defaults.adapter;
const path = "/telegram-crm/lead-discovery/sources";
function signIn(actor: string) {
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: actor })).replace(/=+$/, "")}.unsigned`,
  );
}

describe("Lead History scope-bound transport", () => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    config,
    data: {},
    headers: {},
    status: 200,
    statusText: "OK",
  }));

  beforeEach(() => {
    adapter.mockClear();
    api.defaults.adapter = adapter;
    localStorage.setItem(workspaceKey, scope.workspaceId);
    signIn(scope.actorId);
    vi.mocked(productionActionHeaders).mockResolvedValue(undefined);
  });
  afterEach(() => {
    api.defaults.adapter = adapterBefore;
    localStorage.removeItem(workspaceKey);
    clearAccessToken();
  });

  it("binds both reads and every history command to the original actor and workspace", async () => {
    const signal = new AbortController().signal;
    await leadDiscoveryApi.configForScope(scope, signal);
    await leadDiscoveryApi.historyJob(scope, "source/1", signal);
    await leadDiscoveryApi.pipelineProgress(scope, "source/1", signal);
    for (const action of ["start", "pause", "resume"] as const)
      await leadDiscoveryApi.historyAction(scope, "source/1", action);
    expect(adapter).toHaveBeenCalledTimes(6);
    const [configRead, job, progress, ...actions] = adapter.mock.calls.map(
      ([config]) => config,
    );
    expect(configRead.url).toBe("/telegram-crm/lead-discovery/config");
    expect(job.url).toBe(`${path}/source%2F1/autopilot`);
    expect(progress.url).toBe(`${path}/source%2F1/autopilot/progress`);
    for (const config of [configRead, job, progress]) {
      expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
      expect(config.signal).toBe(signal);
    }
    expect(actions.map((config) => config.url)).toEqual(
      ["start", "pause", "resume"].map(
        (action) => `${path}/source%2F1/autopilot/${action}`,
      ),
    );
    for (const [config] of adapter.mock.calls) {
      expect(config.headers.get("X-Workspace-Id")).toBe(scope.workspaceId);
      expect(config).toMatchObject({ expectedScope: scope });
    }
  });

  it.each(["actor", "workspace"] as const)(
    "cancels stale reads and writes after %s change",
    async (change) => {
      if (change === "actor") signIn("actor-two");
      else localStorage.setItem(workspaceKey, "workspace-two");
      await expect(
        leadDiscoveryApi.historyJob(scope, "source-1"),
      ).rejects.toThrow(/workspace or account changed/);
      await expect(
        leadDiscoveryApi.pipelineProgress(scope, "source-1"),
      ).rejects.toThrow(/workspace or account changed/);
      await expect(
        leadDiscoveryApi.historyAction(scope, "source-1", "start"),
      ).rejects.toThrow(/workspace or account changed/);
      expect(adapter).not.toHaveBeenCalled();
    },
  );

  it("rechecks actor and workspace after an awaited production confirmation before dispatch", async () => {
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(productionActionHeaders).mockImplementationOnce(async () => {
      entered();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const request = leadDiscoveryApi.historyAction(scope, "source-1", "resume");
    await waiting;
    signIn("actor-two");
    release();
    await expect(request).rejects.toThrow(/workspace or account changed/);
    expect(adapter).not.toHaveBeenCalled();
  });
});
