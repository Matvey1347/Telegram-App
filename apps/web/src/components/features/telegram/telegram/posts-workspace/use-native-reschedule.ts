"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  TelegramNativeRescheduleCommand,
  TelegramNativeRescheduleOperation,
} from "@telegram-system/shared";
import type { TelegramManagedPost } from "@/lib/api-types/telegram/telegram-posts";
import {
  api,
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import {
  getAccessToken,
  getAccessTokenSubject,
} from "@/lib/features/identity/auth";
import { telegramPostKeys } from "@/lib/query-keys";
import {
  invalidateManagedPostScheduleReads,
  newestManagedPost,
  reconcileManagedPost,
} from "../managed-post-cache";
import { useDurableImportOperation } from "../use-durable-import-operation";
import type { useTelegramPostEditorState } from "./use-telegram-post-editor-state";

type Input = Omit<TelegramNativeRescheduleCommand, "clientCommandId">;
const config = (expectedScope: ApiRequestScope, signal?: AbortSignal) => ({
  expectedScope,
  signal,
  headers: { "X-Bypass-Response-Cache": "1" },
  feedback: { mode: "managed" as const },
});

export function useNativeReschedule(
  open: boolean,
  channelId: string,
  {
    editing,
    setEditing,
  }: Pick<
    ReturnType<typeof useTelegramPostEditorState>,
    "editing" | "setEditing"
  >,
) {
  const client = useQueryClient();
  const postId = editing?.id ?? "";
  const postPath = `/telegram-channels/${encodeURIComponent(channelId)}/managed-posts/${encodeURIComponent(postId)}`;
  const path = `${postPath}/native-reschedule`;
  const listKeyFor = useCallback(
    (workspaceId: string, actorId: string) =>
      telegramPostKeys.nativeRescheduleOperations(
        channelId,
        postId,
        workspaceId,
        actorId,
      ),
    [channelId, postId],
  );
  const applyReceipt = async (receipt: TelegramNativeRescheduleOperation) => {
    const actorId = getAccessTokenSubject(getAccessToken());
    if (
      !actorId ||
      !editing?.workspaceId ||
      receipt.postId !== postId ||
      receipt.channelId !== channelId ||
      !receipt.resultRevision ||
      editing.updatedAt >= receipt.resultRevision
    )
      return;
    const scope = { workspaceId: editing.workspaceId, actorId };
    assertActiveRequestScope(scope);
    const { data } = await api.get<TelegramManagedPost>(
      postPath,
      config(scope),
    );
    assertActiveRequestScope(scope);
    if (
      data.id !== postId ||
      data.telegramChannelId !== channelId ||
      data.workspaceId !== scope.workspaceId ||
      data.updatedAt < receipt.resultRevision
    )
      throw new Error("Could not verify the saved publication schedule.");
    const canonical = newestManagedPost(client, channelId, data);
    reconcileManagedPost(client, channelId, canonical);
    setEditing((current) =>
      current?.id === postId &&
      current.workspaceId === scope.workspaceId &&
      current.updatedAt <= canonical.updatedAt
        ? canonical
        : current,
    );
    await invalidateManagedPostScheduleReads(client, channelId);
  };
  const job = useDurableImportOperation<
    TelegramNativeRescheduleOperation,
    Input
  >({
    open:
      open && Boolean(postId && editing?.scheduleMode === "TELEGRAM_NATIVE"),
    listKeyFor,
    operationApi: {
      list: async (scope, signal) =>
        (
          await api.get<TelegramNativeRescheduleOperation[]>(
            path,
            config(scope, signal),
          )
        ).data,
      detail: async (scope, id, signal) =>
        (
          await api.get<TelegramNativeRescheduleOperation>(
            `${path}/${encodeURIComponent(id)}`,
            config(scope, signal),
          )
        ).data,
      admit: async (scope, input, clientCommandId) =>
        (
          await api.post<TelegramNativeRescheduleOperation>(
            path,
            { ...input, clientCommandId },
            config(scope),
          )
        ).data,
      cancel: async (scope, id) =>
        (
          await api.post<TelegramNativeRescheduleOperation>(
            `${path}/${encodeURIComponent(id)}/cancel`,
            {},
            config(scope),
          )
        ).data,
      commandKey: (workspaceId, actorId, input) =>
        JSON.stringify([
          "native-reschedule",
          workspaceId,
          actorId,
          channelId,
          postId,
          input.originalScheduledAt,
          input.scheduledAt,
          input.expectedRevision,
        ]),
      recoveredCommand: (receipt) => ({
        clientCommandId: receipt.clientCommandId,
        input: {
          originalScheduledAt: receipt.originalScheduledAt,
          scheduledAt: receipt.scheduledAt,
          expectedRevision: receipt.expectedRevision,
        },
      }),
      hasAppliedItems: (receipt) => receipt.status === "SUCCESS",
      expiredCode: "TELEGRAM_NATIVE_RESCHEDULE_COMMAND_EXPIRED",
    },
    onApplied: applyReceipt,
  });
  const eligible = open && editing?.scheduleMode === "TELEGRAM_NATIVE";
  const projectionPending = Boolean(
    job.operation?.status === "SUCCESS" &&
    job.operation.resultRevision &&
    editing &&
    editing.updatedAt < job.operation.resultRevision,
  );
  return {
    ...job,
    projectionPending,
    refresh: () => {
      if (projectionPending && job.operation)
        void applyReceipt(job.operation).catch(() => undefined);
      else job.refresh();
    },
    blocked: Boolean(
      eligible &&
      (!job.ready ||
        job.loading ||
        job.readError ||
        projectionPending ||
        job.anyActive ||
        job.operations.some((receipt) => receipt.status === "UNKNOWN")),
    ),
  };
}
