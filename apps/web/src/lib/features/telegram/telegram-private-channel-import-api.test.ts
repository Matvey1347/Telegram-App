import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { api, silentFeedbackConfig } from "@/lib/http/api-client";
import {
  createTelegramPrivateChannelImportApi,
  PRIVATE_IMPORT_COMMAND_EXPIRED,
  PrivateChannelImportRequestError,
} from "./telegram-private-channel-import-api";

vi.mock("@/lib/http/production-confirmation", () => ({
  productionActionHeaders: vi.fn().mockResolvedValue(undefined),
}));

const client = createTelegramPrivateChannelImportApi(api, silentFeedbackConfig);
const originalAdapter = api.defaults.adapter;
const path = "/telegram-channels/private-import-operations";
const workspaceKey = "selected-workspace-id";
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const admission = {
  clientCommandId: "fixture-command",
  input: "https://t.me/+Fixture_1",
};
const signIn = (actorId: string) => {
  const claims = btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "");
  setAccessToken(`fixture.${claims}.unsigned`);
};

describe("Private channel import API", () => {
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
  });
  afterEach(() => {
    api.defaults.adapter = originalAdapter;
    localStorage.removeItem(workspaceKey);
    clearAccessToken();
  });

  it("sends the invite exclusively in the scoped admission body", async () => {
    const operationId = "operation/1";
    await client.admitPrivateChannelImport(scope, admission);
    await client.listPrivateChannelImports(scope);
    await client.getPrivateChannelImport(scope, operationId);
    await client.checkPrivateChannelImport(scope, operationId);
    await client.cancelPrivateChannelImport(scope, operationId);

    const [post, list, detail, check, cancel] = adapter.mock.calls.map(
      ([config]) => config,
    );
    expect(post).toMatchObject({ method: "post", url: path });
    expect(JSON.parse(post.data)).toEqual(admission);
    expect(list).toMatchObject({ method: "get", url: path });
    expect(detail).toMatchObject({
      method: "get",
      url: `${path}/operation%2F1`,
    });
    expect(check).toMatchObject({
      method: "post",
      url: `${path}/operation%2F1/check`,
    });
    expect(cancel).toMatchObject({
      method: "post",
      url: `${path}/operation%2F1/cancel`,
    });
    for (const config of [post, list, detail, check, cancel]) {
      expect(config.headers.get("X-Workspace-Id")).toBe(scope.workspaceId);
    }
    for (const config of [list, detail, check, cancel])
      expect(config.data).toBeUndefined();
    for (const config of [list, detail])
      expect(config.headers.get("X-Bypass-Response-Cache")).toBe("1");
  });

  it("rejects stale authenticated scope before dispatching admission or check", async () => {
    const inFlight = client.admitPrivateChannelImport(scope, admission);
    signIn("actor-2");
    await expect(inFlight).rejects.toMatchObject({ code: "ERR_CANCELED" });
    await expect(
      client.checkPrivateChannelImport(scope, "operation-1"),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).not.toHaveBeenCalled();
  });

  it.each([
    {
      serverCode: PRIVATE_IMPORT_COMMAND_EXPIRED,
      safeCode: PRIVATE_IMPORT_COMMAND_EXPIRED,
    },
    { serverCode: admission.input, safeCode: undefined },
  ])(
    "exposes safe status and recognized codes without retaining the request",
    async ({ serverCode, safeCode }) => {
      adapter.mockImplementationOnce(async (config) => {
        throw new AxiosError(
          admission.input,
          "ERR_BAD_REQUEST",
          config,
          {},
          {
            config,
            status: 409,
            statusText: "Conflict",
            headers: {},
            data: { code: serverCode, message: admission.input },
          },
        );
      });

      const error = await client
        .admitPrivateChannelImport(scope, admission)
        .catch((failure) => failure);
      expect(error).toBeInstanceOf(PrivateChannelImportRequestError);
      expect(error).toMatchObject({ status: 409, code: safeCode });
      for (const field of ["config", "response", "request", "cause"])
        expect(error).not.toHaveProperty(field);
      expect(String(error)).not.toContain(admission.input);
      expect(JSON.stringify(error)).not.toContain(admission.input);
    },
  );
});
