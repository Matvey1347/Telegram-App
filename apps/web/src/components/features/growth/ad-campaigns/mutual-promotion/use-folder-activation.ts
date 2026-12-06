"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { withFreshApiReads } from "@/lib/http/api-client";
import { mutualPromotionActivationApi } from "@/lib/features/growth/mutual-promotion-activation-api";
import {
  mutualPromotionFolderKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { isCurrentPromotionScope } from "../use-cross-promotion-direct-scope";
import {
  clearFolderActivationCommand,
  folderActivationCommandId,
} from "./folder-activation-command";

export type FolderActivationSelection = {
  scope: ApiRequestScope;
  operationId: string;
};

export async function refreshActivatedFolder(
  client: ReturnType<typeof useQueryClient>,
  folderId: string,
) {
  await withFreshApiReads(() =>
    Promise.all([
      client.invalidateQueries({
        queryKey: mutualPromotionFolderKeys.detail(folderId),
        exact: true,
      }),
      client.invalidateQueries({ queryKey: mutualPromotionFolderKeys.lists() }),
      client.invalidateQueries({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      }),
    ]),
  );
}

export function useFolderActivation(
  onAccepted: (selection: FolderActivationSelection) => void,
) {
  const client = useQueryClient();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: ({
      scope,
      folderId,
      clientCommandId,
    }: {
      scope: ApiRequestScope;
      folderId: string;
      clientCommandId: string;
    }) => mutualPromotionActivationApi.start(scope, folderId, clientCommandId),
    onSuccess: (receipt, { scope, folderId, clientCommandId }) => {
      clearFolderActivationCommand(scope, folderId, clientCommandId);
      if (!isCurrentPromotionScope(scope)) return;
      if (mounted.current) onAccepted({ scope, operationId: receipt.id });
      void client.invalidateQueries({
        queryKey: mutualPromotionFolderKeys.activationHistory(
          scope.workspaceId,
          scope.actorId,
        ),
        exact: true,
      });
      void refreshActivatedFolder(client, receipt.folderId).catch(
        () => undefined,
      );
    },
  });
}

export function folderActivationRequest(
  scope: ApiRequestScope | null,
  folderId: string,
) {
  if (!scope || !isCurrentPromotionScope(scope))
    throw new Error("Current account or workspace is unavailable.");
  return {
    scope,
    folderId,
    clientCommandId: folderActivationCommandId(scope, folderId),
  };
}
