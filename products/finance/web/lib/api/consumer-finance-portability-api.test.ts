import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consumerFinancePortabilityApi,
} from "@consumer-finance/web/lib/api/consumer-finance-portability-api";
import { consumerFinanceHttp } from "@consumer-finance/web/lib/api/consumer-finance-http";

const originalAdapter = consumerFinanceHttp.defaults.adapter;

afterEach(() => {
  consumerFinanceHttp.defaults.adapter = originalAdapter;
  vi.unstubAllGlobals();
});

describe("consumerFinancePortabilityApi", () => {
  it("loads the portability history from the consumer-scoped endpoint", async () => {
    let request: InternalAxiosRequestConfig | undefined;
    consumerFinanceHttp.defaults.adapter = async (config) => {
      request = config;
      return {
        data: { items: [] },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    await expect(
      consumerFinancePortabilityApi.portabilityHistory("bot id"),
    ).resolves.toEqual({ items: [] });
    expect(request?.method).toBe("get");
    expect(request?.url).toBe("/finance-bots/bot id/portability-history");
  });

  it("sends the fixed server confirmation when rolling an import back", async () => {
    let request: InternalAxiosRequestConfig | undefined;
    consumerFinanceHttp.defaults.adapter = async (config) => {
      request = config;
      return {
        data: { importId: "rollback-1", restoredFromImportId: "import/1" },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    await consumerFinancePortabilityApi.rollbackImport("bot", "import/1");

    expect(request?.method).toBe("post");
    expect(request?.url).toBe("/finance-bots/bot/imports/import%2F1/rollback");
    expect(JSON.parse(String(request?.data))).toEqual({
      confirmation: "ROLLBACK FINANCE IMPORT",
    });
  });

  it("hands the file to the server and answers with its run", async () => {
    let request: InternalAxiosRequestConfig | undefined;
    const run = { id: "run-1", state: "RUNNING" };
    consumerFinanceHttp.defaults.adapter = async (config) => {
      request = config;
      return { data: { run }, status: 202, statusText: "Accepted", headers: {}, config };
    };

    await expect(
      consumerFinancePortabilityApi.startImport({
        botId: "bot",
        file: new File(["{}"], "finance.json", { type: "application/json" }),
        mode: "REPLACE",
        replacementCommand: "command",
      }),
    ).resolves.toEqual(run);
    expect(request?.url).toBe("/finance-bots/bot/import-runs");
    const form = request?.data as FormData;
    expect((form.get("file") as File).name).toBe("finance.json");
    expect(form.get("mode")).toBe("REPLACE");
    expect(form.get("replacementCommand")).toBe("command");
  });
});
