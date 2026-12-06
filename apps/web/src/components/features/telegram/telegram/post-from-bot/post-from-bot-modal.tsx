"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  TelegramPostBatch,
  TelegramPostBatchDispatchReceipt,
} from "@telegram-system/shared";
import type { TelegramChannelNetwork } from "@/lib/api";
import type { TelegramChannelSelectOption } from "@/lib/api-types/telegram/telegram-channels";
import { telegramChannelNetworksApi, telegramSystemBotApi } from "@/lib/api";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import {
  apiRequestScopeKey,
  isCurrentApiRequestScope,
  useActiveApiRequestScope,
} from "@/hooks/use-active-api-request-scope";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { usePagination } from "@/hooks/use-pagination";
import {
  telegramPostBatchKeys,
  telegramSystemBotKeys,
  networkKeys,
} from "@/lib/query-keys";
import { telegramPostBatchesApi } from "@/lib/features/telegram/telegram-post-batches-api";
import { PostBatchReceiptHistory } from "./post-batch-receipt-history";
import {
  invalidateBatchTargetReads,
  usePostBatchDispatch,
} from "./use-post-batch-dispatch";
import {
  Button,
  LoadingState,
  Modal,
  ModalBackButton,
} from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import { PostBatchBrowser } from "./post-batch-browser";
import { PostBatchDeliveries } from "./post-batch-deliveries";
import { PostBatchWorkspace } from "./post-batch-workspace";
import {
  addLocalPost,
  createLocalBatch,
  hasMeaningfulLocalBatch,
  markBatchEditedAfterAdmission,
  sameBatchDispatchPayload,
  importLocalPost,
  importLocalPosts,
  type LocalTelegramPostBatch,
} from "./post-batch-model";

type BotImportTarget = {
  kind: "single" | "multiple";
  postIds: string[];
};

function parseBotImportTarget(value: string | null): BotImportTarget | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<BotImportTarget>;
    if (
      (parsed.kind === "single" || parsed.kind === "multiple") &&
      Array.isArray(parsed.postIds) &&
      parsed.postIds.every((postId) => typeof postId === "string")
    ) {
      return { kind: parsed.kind, postIds: parsed.postIds };
    }
  } catch {
    return { kind: "single", postIds: [value] };
  }
  return null;
}

type PostFromBotModalProps = {
  open: boolean;
  channels: TelegramChannelSelectOption[];
  defaultChannelId?: string;
  onClose: () => void;
};

export function PostFromBotModal(props: PostFromBotModalProps) {
  const { t } = useI18n();
  const scope = useActiveApiRequestScope();
  if (!scope)
    return (
      <Modal
        open={props.open}
        title={t("telegram.posts.batch.modalTitle")}
        onClose={props.onClose}
        size="xl"
      >
        <p role="status" className="text-sm text-neutral-400">
          {t("telegram.posts.batch.scopeRequired")}
        </p>
      </Modal>
    );
  return (
    <ScopedPostFromBotModal
      key={apiRequestScopeKey(scope.workspaceId, scope.actorId)}
      {...props}
      scope={scope}
    />
  );
}

function ScopedPostFromBotModal({
  open,
  channels,
  defaultChannelId,
  onClose,
  scope,
}: PostFromBotModalProps & { scope: ApiRequestScope }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const pagination = usePagination({ initialPageSize: 10 });
  const [botImportTarget, setBotImportTarget] =
    useState<BotImportTarget | null>(null);
  const [startingBotImportPostId, setStartingBotImportPostId] = useState<
    string | null
  >(null);
  const [botImportRevision, setBotImportRevision] = useState(0);
  const [lastImportedPostId, setLastImportedPostId] = useState<string | null>(
    null,
  );
  const [editingLocalDraft, setEditingLocalDraft] = useState(false);
  const [localBatch, setLocalBatch] = useState<LocalTelegramPostBatch>(() =>
    createLocalBatch(undefined, false),
  );
  const updateLocalBatch = useCallback((batch: TelegramPostBatch) => {
    setLocalBatch((previous) => markBatchEditedAfterAdmission(previous, batch));
  }, []);
  const [persistenceErrorFor, setPersistenceErrorFor] = useState<string | null>(
    null,
  );
  const [selection, setSelection] = useState<{
    workspaceId: string | undefined;
    batchId: string;
    recoveredReceipt?: boolean;
  }>({ workspaceId: undefined, batchId: "" });
  const connection = useQuery({
    queryKey: telegramSystemBotKeys.connection(),
    queryFn: telegramSystemBotApi.connection,
    enabled: open,
  });
  const workspaceId = scope.workspaceId;
  const botTargetStorageKey = `post-from-bot-import-target:${workspaceId}:${scope.actorId}`;
  useEffect(() => {
    if (!open || !botTargetStorageKey) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const target = parseBotImportTarget(
        window.localStorage.getItem(botTargetStorageKey),
      );
      if (target) setBotImportTarget(target);
    });
    return () => {
      cancelled = true;
    };
  }, [botTargetStorageKey, open]);
  const networks = useQuery<TelegramChannelNetwork[]>({
    queryKey: networkKeys.list(),
    queryFn: telegramChannelNetworksApi.list,
    enabled: open,
  });
  const batches = useQuery({
    queryKey: telegramPostBatchKeys.list(scope, {
      page: pagination.page,
      pageSize: pagination.pageSize,
    }),
    queryFn: ({ signal }) =>
      telegramPostBatchesApi.list(
        {
          page: pagination.page,
          pageSize: pagination.pageSize,
        },
        scope,
        signal,
      ),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const selectedBatchId =
    selection.workspaceId === workspaceId ? selection.batchId : "";
  const activeBatchId = selectedBatchId;
  const detail = useQuery({
    queryKey: telegramPostBatchKeys.detail(scope, activeBatchId),
    queryFn: ({ signal }) =>
      telegramPostBatchesApi.detail(activeBatchId, scope, signal),
    enabled: open && Boolean(activeBatchId),
  });

  const refreshedReceiptBatches = useRef(new Set<string>());
  useEffect(() => {
    if (
      !open ||
      !selection.recoveredReceipt ||
      !detail.data ||
      detail.data.id !== selection.batchId ||
      !isCurrentApiRequestScope(scope) ||
      refreshedReceiptBatches.current.has(detail.data.id)
    )
      return;
    refreshedReceiptBatches.current.add(detail.data.id);
    void invalidateBatchTargetReads(queryClient, detail.data.channelIds);
  }, [detail.data, open, queryClient, scope, selection]);

  const localDrafts = useWorkspaceModalDrafts<LocalTelegramPostBatch>({
    // Legacy workspace-only drafts lack an author. Preserve the old key, but
    // never hydrate it into a different authenticated account.
    namespace: `telegram-post-batches:draft:${scope.actorId}`,
    workspaceId,
    schemaVersion: 1,
    open,
    enabled: Boolean(workspaceId),
    value: localBatch,
    createInitialValue: () => createLocalBatch(defaultChannelId),
    onRestore: (batch, savedDraft) => {
      setLocalBatch(batch);
      if (savedDraft) setEditingLocalDraft(true);
    },
    isMeaningful: hasMeaningfulLocalBatch,
    previewFor: (batch) => ({
      title: batch.title || "Untitled post batch",
      subtitle: `${batch.posts.length} posts · ${batch.channelIds.length} channels`,
      avatars: channels
        .filter((channel) => batch.channelIds.includes(channel.id))
        .map((channel) => ({
          label: channel.title,
          imageUrl: channel.photoUrl,
        })),
    }),
  });
  const openAcceptedBatch = (
    receipt: TelegramPostBatchDispatchReceipt,
    recoveredReceipt = false,
    submitted?: TelegramPostBatch,
  ) => {
    if (!isCurrentApiRequestScope(scope)) return;
    // A fresh 202 proves the concrete submitted body. History only proves a
    // UUID, so an edited or cross-tab-replaced draft must be left intact.
    const matches = (
      candidate: LocalTelegramPostBatch,
      snapshot: LocalTelegramPostBatch,
    ) =>
      candidate.id === receipt.clientCommandId &&
      sameBatchDispatchPayload(candidate, snapshot) &&
      (submitted
        ? sameBatchDispatchPayload(candidate, submitted)
        : !!candidate.admissionAttempted &&
          !candidate.changedAfterAdmission &&
          !snapshot.changedAfterAdmission);
    if (editingLocalDraft) {
      const cleared =
        receipt.clientCommandId === localBatch.id &&
        localDrafts.clearCurrentDraftIf((stored) =>
          matches(stored, localBatch),
        );
      if (!cleared) localDrafts.reloadDraftPicker();
    } else {
      const matchingDraft = localDrafts.pendingDrafts.find(
        (draft) => draft.form.id === receipt.clientCommandId,
      );
      if (
        matchingDraft &&
        !localDrafts.deleteDraftIf(matchingDraft, (stored) =>
          matches(stored, matchingDraft.form),
        )
      )
        localDrafts.reloadDraftPicker();
    }
    setEditingLocalDraft(false);
    setSelection({ workspaceId, batchId: receipt.batchId, recoveredReceipt });
    if (recoveredReceipt)
      void queryClient.invalidateQueries({
        queryKey: telegramPostBatchKeys.lists(scope),
      });
    void queryClient.invalidateQueries({
      queryKey: telegramPostBatchKeys.detail(scope, receipt.batchId),
      exact: true,
    });
  };
  const dispatch = usePostBatchDispatch({
    scope,
    open,
    draftId: editingLocalDraft ? localBatch.id : null,
    onAccepted: (receipt, submitted) =>
      openAcceptedBatch(receipt, false, submitted),
  });
  const dispatchError =
    dispatch.isError && dispatch.variables?.id === localBatch.id;
  const unconfirmedDispatch =
    !!localBatch.admissionAttempted && !dispatch.isPending;
  const botFlow = useTelegramSystemBotPostFlow({
    mode: "multiple",
    recoveryKey: `post-from-bot:${scope.actorId}`,
    importContext: "Mass publication",
    workspaceId,
    botUsername: connection.data?.botUsername,
    enabled: open,
    onImported: (imported) => {
      const target =
        parseBotImportTarget(
          botTargetStorageKey
            ? window.localStorage.getItem(botTargetStorageKey)
            : null,
        ) ?? botImportTarget;
      if (!target || !isCurrentApiRequestScope(scope)) return;
      if (target.kind === "single") {
        const postId = target.postIds[0];
        const first = imported[0];
        if (!postId || !first) return;
        setLocalBatch((batch) =>
          markBatchEditedAfterAdmission(
            batch,
            importLocalPost(batch, postId, first),
          ),
        );
        setLastImportedPostId(postId);
      } else {
        const result = importLocalPosts(localBatch, target.postIds, imported);
        setLocalBatch((previous) =>
          markBatchEditedAfterAdmission(previous, result.batch),
        );
        setLastImportedPostId(result.importedPostIds.at(-1) ?? null);
      }
      setBotImportRevision((revision) => revision + 1);
      setBotImportTarget(null);
      if (botTargetStorageKey)
        window.localStorage.removeItem(botTargetStorageKey);
    },
    errorCopy: {
      read: t("telegram.posts.batch.importReadError"),
      start: t("telegram.posts.batch.importStartError"),
    },
  });
  useEffect(() => {
    if (botFlow.terminalStatus && botTargetStorageKey)
      window.localStorage.removeItem(botTargetStorageKey);
  }, [botFlow.terminalStatus, botTargetStorageKey]);
  const startBotImport = async (target: BotImportTarget) => {
    setStartingBotImportPostId(
      target.kind === "single" ? (target.postIds[0] ?? null) : "all",
    );
    try {
      const started = await botFlow.startImport();
      if (!started) return;
      setBotImportTarget(target);
      if (botTargetStorageKey)
        window.localStorage.setItem(
          botTargetStorageKey,
          JSON.stringify(target),
        );
    } finally {
      setStartingBotImportPostId(null);
    }
  };
  const startBotImportForPost = (postId: string) =>
    startBotImport({ kind: "single", postIds: [postId] });
  const startBotImportForBatch = (postIds: string[]) =>
    startBotImport({ kind: "multiple", postIds });

  const close = () => {
    setSelection({ workspaceId, batchId: "" });
    if (editingLocalDraft) localDrafts.showDraftPicker();
    setEditingLocalDraft(false);
    onClose();
  };
  const closeEditor = () => {
    setSelection({ workspaceId, batchId: "" });
    if (editingLocalDraft) localDrafts.showDraftPicker();
    setEditingLocalDraft(false);
  };
  const connected =
    connection.data?.connected === true &&
    connection.data.currentWorkspaceId === workspaceId;
  const botUsername = connection.data?.botUsername?.replace(/^@+/, "") ?? "";

  return (
    <>
      <Modal
        open={open && !activeBatchId && !editingLocalDraft}
        onClose={close}
        title={t("telegram.posts.batch.modalTitle")}
        size="xl"
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 sm:px-5">
          {!connected && !connection.isLoading ? (
            <div className="mb-4 rounded-lg border border-amber-900/70 bg-amber-950/20 p-3 text-sm text-amber-100">
              <p>{t("telegram.posts.batch.connectBotHint")}</p>
              {botUsername ? (
                <a
                  href={`https://t.me/${encodeURIComponent(botUsername)}?start=connect`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex font-medium text-blue-300 hover:text-blue-200"
                >
                  {t("telegram.posts.batch.connectBot")}
                </a>
              ) : null}
            </div>
          ) : null}
          {dispatchError ? (
            <p
              role="alert"
              className="mb-4 rounded-lg bg-rose-950/30 p-3 text-sm text-rose-200"
            >
              {t("telegram.posts.batch.dispatchUnconfirmed")}
            </p>
          ) : null}
          <div className="space-y-4">
            <PostBatchReceiptHistory
              scope={scope}
              onOpen={(receipt) => openAcceptedBatch(receipt, true)}
            />
            <PostBatchBrowser
              data={batches.data}
              loading={batches.isLoading}
              error={Boolean(batches.error)}
              fetching={batches.isFetching}
              canCreate={Boolean(workspaceId)}
              drafts={localDrafts.pendingDrafts}
              onCreate={() => {
                localDrafts.createNewDraft();
                setEditingLocalDraft(true);
              }}
              onOpen={(batch) =>
                setSelection({ workspaceId, batchId: batch.id })
              }
              onContinueDraft={localDrafts.continueDraft}
              onDeleteDraft={(draft) => {
                localDrafts.deleteDraft(draft);
                setEditingLocalDraft(false);
              }}
              onPageChange={pagination.setPage}
              onPageSizeChange={pagination.setPageSize}
            />
          </div>
        </div>
      </Modal>
      <Modal
        open={open && (Boolean(activeBatchId) || editingLocalDraft)}
        onClose={close}
        title={
          editingLocalDraft
            ? localBatch.title
            : (detail.data?.title ?? t("telegram.posts.batch.modalTitle"))
        }
        size="xl"
        leadingHeaderAction={
          <ModalBackButton
            label={t("telegram.posts.batch.backToList")}
            onClick={closeEditor}
          />
        }
      >
        <main className="min-w-0 space-y-4">
          {botFlow.error ? (
            <p
              role="alert"
              className="rounded-lg bg-rose-950/30 p-3 text-sm text-rose-200"
            >
              {botFlow.error}
            </p>
          ) : null}
          {botFlow.importStatus === "done" ? (
            <p className="rounded-lg bg-emerald-950/30 p-3 text-sm text-emerald-200">
              {t("telegram.posts.batch.imported")}
            </p>
          ) : null}
          {botFlow.importStatus === "waiting" ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => void botFlow.checkImport()}
              >
                <RefreshCw size={16} />
                {t("telegram.posts.batch.checkAgain")}
              </Button>
            </div>
          ) : null}
          {persistenceErrorFor === localBatch.id && editingLocalDraft ? (
            <p
              role="alert"
              className="rounded-lg bg-rose-950/30 p-3 text-sm text-rose-200"
            >
              {t("telegram.posts.batch.dispatchPersistenceError")}
            </p>
          ) : null}
          {(dispatchError || unconfirmedDispatch) && editingLocalDraft ? (
            <>
              <p
                role="alert"
                className="rounded-lg bg-rose-950/30 p-3 text-sm text-rose-200"
              >
                {t("telegram.posts.batch.dispatchUnconfirmed")}
              </p>
              <PostBatchReceiptHistory
                scope={scope}
                commandId={localBatch.id}
                onOpen={(receipt) => openAcceptedBatch(receipt, true)}
              />
            </>
          ) : null}
          {!editingLocalDraft && detail.isLoading ? <LoadingState /> : null}
          {!editingLocalDraft && detail.error ? (
            <p
              role="alert"
              className="rounded-lg bg-rose-950/30 p-3 text-sm text-rose-200"
            >
              {t("telegram.posts.batch.detailError")}
            </p>
          ) : null}
          {editingLocalDraft ? (
            <PostBatchWorkspace
              key={`${localBatch.id}:${botImportRevision}`}
              batch={localBatch}
              initialSelectedPostId={lastImportedPostId}
              channels={channels}
              networks={networks.data ?? []}
              saving={false}
              dispatching={
                dispatch.isPending && dispatch.variables?.id === localBatch.id
              }
              botImportingPostId={
                botFlow.importStatus === "working"
                  ? startingBotImportPostId === "all"
                    ? null
                    : startingBotImportPostId
                  : botFlow.importStatus === "waiting" &&
                      botImportTarget?.kind === "single"
                    ? (botImportTarget.postIds[0] ?? null)
                    : null
              }
              botImportingAll={
                (botFlow.importStatus === "working" &&
                  startingBotImportPostId === "all") ||
                (botFlow.importStatus === "waiting" &&
                  botImportTarget?.kind === "multiple")
              }
              canImportFromBot={connected}
              onSave={async () => undefined}
              onDispatch={async (batch) => {
                if (!isCurrentApiRequestScope(scope))
                  throw new Error(t("telegram.posts.batch.scopeRequired"));
                const attempted: LocalTelegramPostBatch = {
                  ...batch,
                  admissionAttempted: true,
                  ...(localBatch.admissionAttempted &&
                    (localBatch.changedAfterAdmission ||
                      !sameBatchDispatchPayload(localBatch, batch)) && {
                      changedAfterAdmission: true,
                    }),
                };
                if (!localDrafts.checkpointCurrentDraft(attempted)) {
                  setPersistenceErrorFor(batch.id);
                  throw new Error(
                    t("telegram.posts.batch.dispatchPersistenceError"),
                  );
                }
                setPersistenceErrorFor(null);
                setLocalBatch(attempted);
                await dispatch.mutateAsync(batch);
              }}
              onAddPost={async (batch) => addLocalPost(batch)}
              onDraftChange={updateLocalBatch}
              onImportPostFromBot={(postId) => {
                void startBotImportForPost(postId);
              }}
              onImportPostsFromBot={(postIds) => {
                void startBotImportForBatch(postIds);
              }}
            />
          ) : detail.data ? (
            <>
              <PostBatchWorkspace
                key={`${detail.data.id}:${detail.data.version}`}
                batch={detail.data}
                channels={channels}
                networks={networks.data ?? []}
                saving={false}
                dispatching={dispatch.isPending}
                botImportingPostId={
                  botFlow.importStatus === "working" ||
                  botFlow.importStatus === "waiting"
                    ? botImportTarget?.kind === "single"
                      ? (botImportTarget.postIds[0] ?? null)
                      : null
                    : null
                }
                botImportingAll={
                  (botFlow.importStatus === "working" ||
                    botFlow.importStatus === "waiting") &&
                  botImportTarget?.kind === "multiple"
                }
                canImportFromBot={connected}
                onSave={async () => undefined}
                onDispatch={async () => undefined}
                onAddPost={async (batch) => batch}
              />
              {detail.data.deliveryCount > 0 ||
              detail.data.status !== "DRAFT" ? (
                <PostBatchDeliveries scope={scope} batchId={detail.data.id} />
              ) : null}
            </>
          ) : null}
        </main>
      </Modal>
    </>
  );
}
