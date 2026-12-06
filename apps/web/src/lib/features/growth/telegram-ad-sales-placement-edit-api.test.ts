import type { AxiosInstance } from "axios";
import { describe, expect, it, vi } from "vitest";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

describe("placement edit receipt transport", () => {
  it("checks the saved native placement with scope and no command UUID or body", async () => {
    const proof = {operationId:"op",managedPostId:"post",publishedAt:"2026-12-01T10:00:00Z",verifiedAt:"2026-12-01T10:01:00Z",messageIds:["12"]};
    const http = {post:vi.fn().mockResolvedValue({data:proof})};
    const api = createTelegramAdSalesApi({api:http as unknown as AxiosInstance,getPaginated:vi.fn(),silentFeedbackConfig:{},streamProgressAction:vi.fn()});
    const scope={workspaceId:"workspace-a",actorId:"actor-a"};
    expect(await api.checkNativePlacementPublication(scope,"sale/a","placement/b")).toEqual(proof);
    expect(http.post).toHaveBeenCalledExactlyOnceWith("/telegram-ad-sales/sale%2Fa/placements/placement%2Fb/native-publication/check",undefined,{expectedScope:scope});
  });

  it("admits, reads and explicitly cancels a batch using only scoped exact URLs", async () => {
    const payload = {clientCommandId:crypto.randomUUID(),expectedSaleUpdatedAt:"2026-12-06T10:00:00.000Z",placements:["a","b"].map(placementId=>({placementId,expectedUpdatedAt:"2026-12-06T10:00:00.000Z",agreedPrice:150}))};
    const receipt = {id:"batch",clientCommandId:payload.clientCommandId};
    const http = {post:vi.fn().mockResolvedValue({data:receipt}),get:vi.fn().mockResolvedValue({data:receipt})};
    const api=createTelegramAdSalesApi({api:http as unknown as AxiosInstance,getPaginated:vi.fn(),silentFeedbackConfig:{},streamProgressAction:vi.fn()});
    const scope={workspaceId:"workspace-a",actorId:"actor-a"}, signal=new AbortController().signal;
    const path="/telegram-ad-sales/sale%2Fa/price-batch-operations";
    expect(await api.admitPlacementPriceBatch(scope,"sale/a",payload)).toEqual(receipt);
    expect(await api.getPlacementPriceBatch(scope,"sale/a",payload.clientCommandId,signal)).toEqual(receipt);
    expect(await api.cancelPlacementPriceBatch(scope,"sale/a",payload.clientCommandId)).toEqual(receipt);
    expect(http.post).toHaveBeenNthCalledWith(1,path,payload,{expectedScope:scope});
    expect(http.get).toHaveBeenCalledExactlyOnceWith(`${path}/${payload.clientCommandId}`,{expectedScope:scope,signal,headers:{"X-Bypass-Response-Cache":"1"}});
    expect(http.post).toHaveBeenNthCalledWith(2,`${path}/${payload.clientCommandId}/cancel`,undefined,{expectedScope:scope});
  });

  it("writes and reads only the scoped immutable local edit receipt",async()=>{
    const payload={clientCommandId:crypto.randomUUID(),expectedSaleUpdatedAt:"2026-12-06T10:00:00.000Z",paymentNotes:[]};
    const receipt={id:"notes",clientCommandId:payload.clientCommandId,status:"SUCCESS"};
    const http={post:vi.fn().mockResolvedValue({data:receipt}),get:vi.fn().mockResolvedValue({data:receipt})};
    const api=createTelegramAdSalesApi({api:http as unknown as AxiosInstance,getPaginated:vi.fn(),silentFeedbackConfig:{},streamProgressAction:vi.fn()});
    const scope={workspaceId:"workspace-a",actorId:"actor-a"},signal=new AbortController().signal;
    const path="/telegram-ad-sales/sale%2Fa/local-edit-receipts";
    expect(await api.editLocalSaleWithReceipt(scope,"sale/a",payload)).toEqual(receipt);
    expect(await api.getLocalEditReceipt(scope,"sale/a",payload.clientCommandId,signal)).toEqual(receipt);
    expect(http.post).toHaveBeenCalledExactlyOnceWith(path,payload,{expectedScope:scope});
    expect(http.get).toHaveBeenCalledExactlyOnceWith(`${path}/${payload.clientCommandId}`,{expectedScope:scope,signal,headers:{"X-Bypass-Response-Cache":"1"}});
  });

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
