import type { AxiosInstance } from "axios";
import { describe, expect, it, vi } from "vitest";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

describe("placement edit receipt transport", () => {
  it("uses one scoped command and an uncached exact receipt read", async () => {
    const receipt = { status: "SUCCESS", clientCommandId: crypto.randomUUID() };
    const http = {
      post: vi.fn().mockResolvedValue({ data: receipt }),
      get: vi.fn().mockResolvedValue({ data: receipt }),
    };
    const api = createTelegramAdSalesApi({
      api: http as unknown as AxiosInstance,
      getPaginated: vi.fn(),
      silentFeedbackConfig: {},
      streamProgressAction: vi.fn(),
    });
    const scope = { workspaceId: "workspace-a", actorId: "actor-a" };
    const payload = {
      clientCommandId: receipt.clientCommandId,
      edit: { expectedUpdatedAt: "2026-12-06T12:00:00.000Z", agreedPrice: 100 },
    };
    const signal = new AbortController().signal;
    const path =
      "/telegram-ad-sales/sale%2Fa/placements/placement%2Fb/edit-receipts";
    expect(
      await api.editPlacementWithReceipt(
        scope,
        "sale/a",
        "placement/b",
        payload,
      ),
    ).toEqual(receipt);
    expect(
      await api.getPlacementEditReceipt(
        scope,
        "sale/a",
        "placement/b",
        payload.clientCommandId,
        signal,
      ),
    ).toEqual(receipt);
    await api.getSale("sale/a", scope, signal);
    expect(http.post).toHaveBeenCalledExactlyOnceWith(path, payload, {
      expectedScope: scope,
    });
    expect(http.get).toHaveBeenNthCalledWith(1,
      `${path}/${payload.clientCommandId}`,
      {
        expectedScope: scope,
        signal,
        headers: { "X-Bypass-Response-Cache": "1" },
      },
    );
    expect(http.get).toHaveBeenNthCalledWith(2, "/telegram-ad-sales/sale%2Fa", {
      expectedScope: scope, signal, headers: { "X-Bypass-Response-Cache": "1" },
    });
  });
});
