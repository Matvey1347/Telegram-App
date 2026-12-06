"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type {
  LeadHistoryCommandInput,
  LeadHistoryCommandKind,
  LeadHistoryCommandReceipt,
  LeadPipelineProgress,
} from "@telegram-system/shared";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import { isCurrentApiRequestScope } from "@/hooks/use-active-api-request-scope";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import {
  clearLeadHistoryCommand,
  leadHistoryCommandSnapshot,
  parseLeadHistoryCommand,
  persistLeadHistoryCommand,
  readLeadHistoryCommand,
  subscribeLeadHistoryCommand,
} from "./lead-history-command-store";

function receiptNotFound(error: unknown) {
  return isAxiosError(error) && error.response?.status === 404;
}

// A legacy backend omitting controls or generation is not proof of a changed generation.
export function authoritativeHistoryGeneration(
  progress: LeadPipelineProgress | undefined,
): string | null | undefined {
  if (
    !progress?.controls ||
    (progress.collection && progress.collection.generationId === undefined)
  )
    return undefined;
  return progress.collection?.generationId ?? null;
}

function sameReceipt(
  receipt: LeadHistoryCommandReceipt,
  sourceId: string,
  input: LeadHistoryCommandInput,
) {
  return (
    receipt.sourceId === sourceId &&
    receipt.clientCommandId === input.clientCommandId &&
    receipt.kind === input.kind &&
    (!receipt.collection ||
      (receipt.collection.sourceId === sourceId &&
        (receipt.collection.generationId ?? null) === receipt.generationId)) &&
    (input.kind === "START"
      ? Boolean(receipt.collection) &&
        Boolean(receipt.generationId) &&
        receipt.generationId !== input.expectedGenerationId
      : receipt.generationId === input.expectedGenerationId)
  );
}

export function useLeadHistoryCommands(
  scope: ApiRequestScope,
  sourceId: string,
) {
  const { workspaceId, actorId } = scope;
  const request = useMemo(
    () => ({ workspaceId, actorId }),
    [workspaceId, actorId],
  );
  const historyKey = useMemo(
    () => leadKeys.historyCommands(workspaceId, actorId, sourceId),
    [workspaceId, actorId, sourceId],
  );
  const progressKey = useMemo(
    () => leadKeys.history(workspaceId, actorId, sourceId),
    [workspaceId, actorId, sourceId],
  );
  const client = useQueryClient();
  const visible = useDocumentVisibility();
  const snapshot = useSyncExternalStore(
    subscribeLeadHistoryCommand,
    useCallback(
      () => leadHistoryCommandSnapshot(request, sourceId),
      [request, sourceId],
    ),
    () => null,
  );
  const { pending, storageError } = useMemo(() => {
    try {
      return {
        pending: parseLeadHistoryCommand(snapshot),
        storageError: false,
      };
    } catch {
      return { pending: null, storageError: true };
    }
  }, [snapshot]);
  const [localError, setLocalError] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const dismissController = useRef<AbortController | null>(null);
  useEffect(
    () => () => dismissController.current?.abort(),
    [request, sourceId],
  );
  const [lastReceipt, setLastReceipt] =
    useState<LeadHistoryCommandReceipt | null>(null);
  const pendingActions = useIsMutating({
    mutationKey: progressKey,
    exact: true,
  });

  const history = useQuery({
    queryKey: historyKey,
    queryFn: async ({ signal }) => {
      assertActiveRequestScope(request);
      const result = await leadDiscoveryApi.historyCommands(
        request,
        sourceId,
        signal,
      );
      assertActiveRequestScope(request);
      return result;
    },
    enabled: visible,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const verification = useQuery({
    queryKey: leadKeys.historyCommandReceipt(
      workspaceId,
      actorId,
      sourceId,
      pending?.clientCommandId ?? "",
    ),
    queryFn: async ({ signal }) => {
      if (!pending) throw new Error("No pending history command.");
      assertActiveRequestScope(request);
      const result = await leadDiscoveryApi.historyCommandReceipt(
        request,
        sourceId,
        pending.clientCommandId,
        signal,
      );
      assertActiveRequestScope(request);
      if (!sameReceipt(result, sourceId, pending))
        throw new Error("Lead History receipt does not match pending command.");
      return result;
    },
    enabled: visible && Boolean(pending) && pendingActions === 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const accept = useCallback(
    async (
      receipt: LeadHistoryCommandReceipt,
      input: LeadHistoryCommandInput,
    ) => {
      if (!sameReceipt(receipt, sourceId, input))
        throw new Error("Lead History receipt does not match pending command.");
      // Do not release the pointer until the authoritative live progress read
      // settles. A receipt proves acceptance, never completion.
      try {
        if (!isCurrentApiRequestScope(request)) return;
        const reloadHistory =
          !client.getQueryData(historyKey) ||
          client.getQueryState(historyKey)?.fetchStatus === "fetching";
        await client.cancelQueries({ queryKey: historyKey, exact: true });
        if (!isCurrentApiRequestScope(request)) return;
        setLastReceipt(receipt);
        client.setQueryData<LeadHistoryCommandReceipt[]>(historyKey, (old) => {
          const entries = old ?? [];
          return entries.some(({ id }) => id === receipt.id)
            ? entries
            : [receipt, ...entries]
                .sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt))
                .slice(0, 20);
        });
        await Promise.all([
          ...(reloadHistory
            ? [
                client.invalidateQueries({
                  queryKey: historyKey,
                  exact: true,
                  refetchType: "active",
                }),
              ]
            : []),
          client.invalidateQueries({
            queryKey: progressKey,
            exact: true,
            refetchType: "active",
          }),
        ]);
      } finally {
        // An accepted receipt may finish after closing or changing scope. Clear
        // only its own persisted pointer; never invalidate another actor's view.
        clearLeadHistoryCommand(request, sourceId, input);
      }
    },
    [request, sourceId, client, historyKey, progressKey],
  );

  const admission = useMutation({
    mutationKey: progressKey,
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      input,
      fresh,
    }: {
      input: LeadHistoryCommandInput;
      fresh: boolean;
    }) => {
      assertActiveRequestScope(request);
      if (fresh) persistLeadHistoryCommand(request, sourceId, input);
      const persisted = readLeadHistoryCommand(request, sourceId);
      if (!persisted || JSON.stringify(persisted) !== JSON.stringify(input))
        throw new Error(
          "Lead History command identity changed before dispatch.",
        );
      const receipt = await leadDiscoveryApi.admitHistoryCommand(
        request,
        sourceId,
        input,
      );
      if (!sameReceipt(receipt, sourceId, input))
        throw new Error("Lead History receipt does not match pending command.");
      return receipt;
    },
    onSuccess: async (receipt, { input }) => {
      await accept(receipt, input).catch(() => setLocalError(true));
    },
    onError: () => {
      try {
        if (!readLeadHistoryCommand(request, sourceId)) setLocalError(true);
      } catch {
        setLocalError(true);
      }
    },
  });

  useEffect(() => {
    if (!pending || !verification.data || !isCurrentApiRequestScope(request))
      return;
    void accept(verification.data, pending).catch(() => setLocalError(true));
  }, [accept, pending, request, verification.data, verification.dataUpdatedAt]);

  const busy =
    pendingActions > 0 ||
    admission.isPending ||
    verification.isFetching ||
    dismissing;
  const receiptMissing =
    verification.isError && receiptNotFound(verification.error);
  const start = (
    kind: LeadHistoryCommandKind,
    expectedGenerationId: string | null,
  ) => {
    if (busy || pending || storageError) return;
    try {
      assertActiveRequestScope(request);
      const input = {
        clientCommandId: crypto.randomUUID(),
        kind,
        expectedGenerationId,
      };
      setLocalError(false);
      admission.mutate({ input, fresh: true });
    } catch {
      setLocalError(true);
    }
  };
  const retry = () => {
    if (!pending || busy || storageError || !receiptMissing) return;
    try {
      assertActiveRequestScope(request);
      setLocalError(false);
      admission.mutate({ input: pending, fresh: false });
    } catch {
      setLocalError(true);
    }
  };
  const dismissObsolete = async () => {
    if (!pending || busy || storageError || !receiptMissing) return;
    const input = pending;
    const controller = new AbortController();
    dismissController.current = controller;
    setDismissing(true);
    try {
      assertActiveRequestScope(request);
      // Exact 404 alone is insufficient. Prove the generation changed first,
      // then check this receipt again. Use awaited fresh reads, not a query
      // observer's cached state when its request is cancelled.
      const fresh = await leadDiscoveryApi.pipelineProgress(
        request,
        sourceId,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      assertActiveRequestScope(request);
      const generation = authoritativeHistoryGeneration(fresh);
      client.setQueryData(progressKey, fresh);
      if (generation === undefined || generation === input.expectedGenerationId)
        return;
      try {
        const found = await leadDiscoveryApi.historyCommandReceipt(
          request,
          sourceId,
          input.clientCommandId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        assertActiveRequestScope(request);
        // A late START could itself have advanced the generation and committed
        // its receipt between the original reads.
        await accept(found, input);
        return;
      } catch (error) {
        if (!receiptNotFound(error)) throw error;
      }
      if (controller.signal.aborted) return;
      assertActiveRequestScope(request);
      clearLeadHistoryCommand(request, sourceId, input);
      setLocalError(false);
    } catch {
      if (!controller.signal.aborted) setLocalError(true);
    } finally {
      if (dismissController.current === controller)
        dismissController.current = null;
      if (!controller.signal.aborted) setDismissing(false);
    }
  };

  return {
    history,
    lastReceipt,
    verification,
    pending,
    storageError,
    localError,
    busy,
    receiptMissing,
    start,
    retry,
    dismissObsolete,
  };
}
