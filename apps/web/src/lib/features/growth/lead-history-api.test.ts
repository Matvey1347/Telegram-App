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
const command = {
  clientCommandId: crypto.randomUUID(),
  kind: "START" as const,
  expectedGenerationId: null,
};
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
    await leadDiscoveryApi.historyCommands(scope, "source/1", signal);
    await leadDiscoveryApi.historyCommandReceipt(
      scope,
      "source/1",
      command.clientCommandId,
      signal,
    );
    await leadDiscoveryApi.admitHistoryCommand(scope, "source/1", command);
    expect(adapter).toHaveBeenCalledTimes(6);
    const [configRead, job, progress, history, receipt, admission] =
      adapter.mock.calls.map(([config]) => config);
    expect(configRead.url).toBe("/telegram-crm/lead-discovery/config");
    expect(job.url).toBe(`${path}/source%2F1/autopilot`);
    expect(progress.url).toBe(`${path}/source%2F1/autopilot/progress`);
    expect(history.url).toBe(`${path}/source%2F1/autopilot/commands`);
    expect(receipt.url).toBe(
      `${path}/source%2F1/autopilot/commands/${command.clientCommandId}`,
    );
    for (const config of [configRead, job, progress, history, receipt]) {
      expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
      expect(config.signal).toBe(signal);
    }
    expect(admission.url).toBe(history.url);
    expect(admission.method).toBe("post");
    expect(JSON.parse(String(admission.data))).toEqual(command);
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
        leadDiscoveryApi.admitHistoryCommand(scope, "source-1", command),
      ).rejects.toThrow(/workspace or account changed/);
      await expect(
        leadDiscoveryApi.historyCommands(scope, "source-1"),
      ).rejects.toThrow(/workspace or account changed/);
      await expect(
        leadDiscoveryApi.historyCommandReceipt(
          scope,
          "source-1",
          command.clientCommandId,
        ),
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
    const request = leadDiscoveryApi.admitHistoryCommand(scope, "source-1", {
      ...command,
      kind: "RESUME",
    });
    await waiting;
    signIn("actor-two");
    release();
    await expect(request).rejects.toThrow(/workspace or account changed/);
    expect(adapter).not.toHaveBeenCalled();
  });
});
