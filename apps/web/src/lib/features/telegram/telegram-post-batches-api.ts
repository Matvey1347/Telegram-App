import type {
  CreateTelegramPostBatchPayload,
  TelegramPostBatchDispatchOperationPayload,
  TelegramPostBatch,
  TelegramPostBatchDeliveryPage,
  TelegramPostBatchDispatchResult,
  TelegramPostBatchDispatchReceipt,
  TelegramPostBatchListResponse,
  UpdateTelegramPostBatchPayload,
} from "@telegram-system/shared";
import type { AxiosInstance } from "axios";
import { api } from "@/lib/api";
import type {
  ApiRequestScope,
  ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const batchPath = "/telegram-post-batches";
const silentFeedback = { feedback: { mode: "silent" } } as never;
const receiptsPath = `${batchPath}/dispatch-operations`;
const scopedRead = (
  scope: ApiRequestScope,
  signal?: AbortSignal,
): ScopeBoundRequestConfig => ({
  expectedScope: scope,
  signal,
  headers: { "X-Bypass-Response-Cache": "1" },
});
const scopedWrite = (scope: ApiRequestScope): ScopeBoundRequestConfig =>
  ({
    feedback: { mode: "silent" },
    expectedScope: scope,
  }) as ScopeBoundRequestConfig;

export function createTelegramPostBatchesApi(client: AxiosInstance) {
  return {
    admitDispatch: async (
      scope: ApiRequestScope,
      payload: TelegramPostBatchDispatchOperationPayload,
    ) =>
      (
        await client.post<TelegramPostBatchDispatchReceipt>(
          receiptsPath,
          payload,
          scopedWrite(scope),
        )
      ).data,
    dispatchHistory: async (scope: ApiRequestScope, signal?: AbortSignal) =>
      (
        await client.get<TelegramPostBatchDispatchReceipt[]>(
          receiptsPath,
          scopedRead(scope, signal),
        )
      ).data,
    dispatchReceipt: async (
      scope: ApiRequestScope,
      operationId: string,
      signal?: AbortSignal,
    ) =>
      (
        await client.get<TelegramPostBatchDispatchReceipt>(
          `${receiptsPath}/${encodeURIComponent(operationId)}`,
          scopedRead(scope, signal),
        )
      ).data,
    create: async (payload: CreateTelegramPostBatchPayload) =>
      (await client.post<TelegramPostBatch>(batchPath, payload, silentFeedback))
        .data,
    importWorkflow: async (workflowId: string) =>
      (
        await client.post<TelegramPostBatch>(
          `${batchPath}/import`,
          { workflowId },
          silentFeedback,
        )
      ).data,
    importPost: async (
      batchId: string,
      postId: string,
      workflowId: string,
      expectedVersion: number,
    ) =>
      (
        await client.post<TelegramPostBatch>(
          `${batchPath}/${batchId}/posts/${postId}/import`,
          { workflowId, expectedVersion },
          silentFeedback,
        )
      ).data,
    list: async (
      params: { page: number; pageSize: number },
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) => {
      const config: ScopeBoundRequestConfig = {
        ...scopedRead(scope, signal),
        params,
      };
      return (
        await client.get<TelegramPostBatchListResponse>(batchPath, config)
      ).data;
    },
    detail: async (
      batchId: string,
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) =>
      (
        await client.get<TelegramPostBatch>(
          `${batchPath}/${encodeURIComponent(batchId)}`,
          scopedRead(scope, signal),
        )
      ).data,
    addPost: async (batchId: string) =>
      (
        await client.post<TelegramPostBatch>(
          `${batchPath}/${batchId}/posts`,
          undefined,
          silentFeedback,
        )
      ).data,
    deliveries: async (
      batchId: string,
      params: { page: number; pageSize: number },
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) => {
      const config: ScopeBoundRequestConfig = {
        ...scopedRead(scope, signal),
        params,
      };
      return (
        await client.get<TelegramPostBatchDeliveryPage>(
          `${batchPath}/${encodeURIComponent(batchId)}/deliveries`,
          config,
        )
      ).data;
    },
    update: async (batchId: string, payload: UpdateTelegramPostBatchPayload) =>
      (
        await client.patch<TelegramPostBatch>(
          `${batchPath}/${batchId}`,
          payload,
        )
      ).data,
    removeDraft: async (batchId: string) =>
      (
        await client.delete<{ success: true }>(
          `${batchPath}/${batchId}`,
          silentFeedback,
        )
      ).data,
    dispatch: async (batchId: string, expectedVersion: number) =>
      (
        await client.post<TelegramPostBatchDispatchResult>(
          `${batchPath}/${batchId}/dispatch`,
          { expectedVersion },
        )
      ).data,
  };
}

export const telegramPostBatchesApi = createTelegramPostBatchesApi(api);
