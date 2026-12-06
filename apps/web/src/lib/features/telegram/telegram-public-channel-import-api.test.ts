import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, silentFeedbackConfig } from "@/lib/http/api-client";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { productionActionHeaders } from "@/lib/http/production-confirmation";
import { createTelegramDraftImportApi } from "./telegram-draft-import-api";
import { createTelegramPublicChannelImportApi } from "./telegram-public-channel-import-api";

const defaultAdapter = api.defaults.adapter;
const workspaceKey = "selected-workspace-id";
const client = createTelegramPublicChannelImportApi(api, silentFeedbackConfig);
const draftClient = createTelegramDraftImportApi(api, silentFeedbackConfig);
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: vi.fn().mockResolvedValue(undefined),
}));

function fixtureToken(actorId: string) {
  const claims = btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "");
  return `fixture.${claims}.unsigned`;
}

describe("Workspace-bound public channel import requests", () => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    config,
    data: [],
    headers: {},
    status: 200,
    statusText: "OK",
  }));

  beforeEach(() => {
    adapter.mockClear();
    api.defaults.adapter = adapter;
    localStorage.setItem(workspaceKey, scope.workspaceId);
    setAccessToken(fixtureToken(scope.actorId));
  });
  afterEach(() => {
    api.defaults.adapter = defaultAdapter;
    localStorage.removeItem(workspaceKey);
    clearAccessToken();
  });

  it("rejects a workspace change before dispatching a public admission or status read", async () => {
    localStorage.setItem(workspaceKey, "workspace-2");

    await expect(
      client.admitPublicChannelImport(scope, {
        inputs: ["@public_fixture"],
        clientCommandId: "fixture-command",
      }),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(client.listPublicChannelImports(scope)).rejects.toMatchObject({
      code: "ERR_CANCELED",
    });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("rejects an admission and a retry if another actor takes over the same workspace before dispatch", async () => {
    const admission = {
      inputs: ["@public_fixture"],
      clientCommandId: "fixture-command",
    };
    const inFlight = client.admitPublicChannelImport(scope, admission);
    setAccessToken(fixtureToken("actor-2"));

    await expect(inFlight).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(
      client.admitPublicChannelImport(scope, admission),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(
      client.cancelPublicChannelImport(scope, "import-1"),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(
      draftClient.listDraftImports("channel-1", scope),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("dispatches current-workspace detail reads without response caching", async () => {
    await client.getPublicChannelImport(scope, "import-1");

    const config = adapter.mock.calls[0][0];
    expect(config.url).toBe("/telegram-channels/import-operations/import-1");
    expect(config.headers.get("X-Workspace-Id")).toBe("workspace-1");
    expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
  });

  it("rechecks the actor after asynchronous mutation preparation", async () => {
    let begin!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    vi.mocked(productionActionHeaders).mockImplementationOnce(async () => {
      begin();
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const admission = client.admitPublicChannelImport(scope, {
      inputs: ["@public_fixture"],
      clientCommandId: "fixture-command",
    });
    await started;
    setAccessToken(fixtureToken("actor-2"));
    finish();

    await expect(admission).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).not.toHaveBeenCalled();
  });
});
