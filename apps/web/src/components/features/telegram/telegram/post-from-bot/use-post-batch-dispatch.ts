"use client";

import { useLayoutEffect, useRef } from "react";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  TelegramPostBatch,
  TelegramPostBatchDispatchReceipt,
} from "@telegram-system/shared";
import { isCurrentApiRequestScope } from "@/hooks/use-active-api-request-scope";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { telegramPostBatchesApi } from "@/lib/features/telegram/telegram-post-batches-api";
import { telegramPostBatchKeys, telegramPostKeys } from "@/lib/query-keys";
import { invalidateManagedPostScheduleReads } from "../managed-post-cache";
import { createAndDispatchPayload } from "./post-batch-model";

export function invalidateBatchTargetReads(
  client: QueryClient,
  channelIds: string[],
) {
  return Promise.allSettled(
    [...new Set(channelIds)].flatMap((channelId) => [
      client.invalidateQueries({
        queryKey: telegramPostKeys.managedLists(channelId),
      }),
      invalidateManagedPostScheduleReads(client, channelId),
      client.invalidateQueries({
        queryKey: telegramPostKeys.postGroups(channelId),
      }),
    ]),
  );
}

export function usePostBatchDispatch({
  scope,
  open,
  draftId,
  onAccepted,
}: {
  scope: ApiRequestScope;
  open: boolean;
  draftId: string | null;
  onAccepted: (
    receipt: TelegramPostBatchDispatchReceipt,
    submitted: TelegramPostBatch,
  ) => void;
}) {
  const client = useQueryClient();
  const editor = useRef({ open, draftId });
  useLayoutEffect(() => {
    editor.current = { open, draftId };
    return () => {
      editor.current = { open: false, draftId: null };
    };
  }, [open, draftId]);
  return useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async (batch: TelegramPostBatch) => {
      // The existing local batch UUID survives all edits and canonical draft restoration.
      const receipt = await telegramPostBatchesApi.admitDispatch(scope, {
        ...createAndDispatchPayload(batch),
        clientCommandId: batch.id,
      });
      if (receipt.clientCommandId !== batch.id)
        throw new Error(
          "Dispatch receipt identity did not match the submitted command",
        );
      return receipt;
    },
    onSuccess: (receipt, batch) => {
      if (
        !isCurrentApiRequestScope(scope) ||
        receipt.clientCommandId !== batch.id
      )
        return;
      client.setQueryData(
        telegramPostBatchKeys.dispatchReceipt(scope, receipt.id),
        receipt,
      );
      void client.invalidateQueries({
        queryKey: telegramPostBatchKeys.dispatchHistory(scope),
        exact: true,
      });
      void client.invalidateQueries({
        queryKey: telegramPostBatchKeys.lists(scope),
      });
      // Only the channels in the authoritative accepted command can have new placements.
      void invalidateBatchTargetReads(client, batch.channelIds);
      if (editor.current.open && editor.current.draftId === batch.id)
        onAccepted(receipt, batch);
    },
  });
}
