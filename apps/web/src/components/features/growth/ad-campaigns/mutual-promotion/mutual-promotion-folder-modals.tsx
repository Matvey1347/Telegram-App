"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateMutualPromotionFolderPayload,
  CreateMutualPromotionPostPayload,
  MutualPromotionExpensePayload,
  MutualPromotionFolderDetail,
  UpdateMutualPromotionPostPayload,
} from "@telegram-system/shared";
import { accountsApi, authApi, telegramChannelsApi, telegramSystemBotApi } from "@/lib/api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { invalidateCalendarChannels } from "@/lib/features/telegram/calendar-cache";
import {
  accountKeys,
  authKeys,
  mutualPromotionFolderKeys,
  telegramChannelKeys,
  telegramSystemBotKeys,
} from "@/lib/query-keys";
import { Button, ErrorState, FormError, FormField, Input, Modal } from "@/components/ui/primitives";
import { MutualPromotionFolderFormModal } from "./mutual-promotion-folder-form-modal";
import { FolderWizard } from "./v2/folder-wizard";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { usePromotionAccess } from "../use-promotion-access";
import type { PromotionKind } from "../cross-promotion-create-steps";
import { MutualPromotionFolderDetailSkeletonModal } from "./mutual-promotion-folder-detail-skeleton-modal";
import { MutualPromotionInviteLinksEditor } from "./mutual-promotion-invite-links-editor";
import { useAppToast } from "@/providers/toast-provider";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import {
  invalidateMutualPromotionFinance,
  reconcileMutualPromotionFolder,
} from "./mutual-promotion-finance-cache";
import { useUiText } from "@/i18n/ui-text";

// Модалка тянет recharts: грузим только при открытии.
const MutualPromotionFolderDetailModal = dynamic(
  () =>
    import("./mutual-promotion-folder-detail-modal").then(
      (m) => m.MutualPromotionFolderDetailModal,
    ),
  { ssr: false, loading: () => null },
);

export type PromotionFolderFlow =
  | { kind: "create"; initialDraftId?: string | null }
  | { kind: "detail"; folderId: string; title?: string }
  | { kind: "delete"; folderId: string; title: string };

export function MutualPromotionFolderModals({
  flow,
  onBack,
  onKind,
  onClose,
}: {
  flow: PromotionFolderFlow;
  onBack?: () => void;
  onKind?: (kind: PromotionKind) => void;
  onClose: () => void;
}) {
  const tx = useUiText();
  const access = usePromotionAccess();
  const queryClient = useQueryClient();
  const v2 = useIsV2();
  const { setProgress } = useAppToast();
  const displayCurrency = useFinanceValuationCurrency();
  const [formOpen, setFormOpen] = useState(flow.kind === "create");
  const [editingFolder, setEditingFolder] = useState<MutualPromotionFolderDetail | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(
    flow.kind === "detail" ? flow.folderId : null,
  );
  const [inviteLinksEditorOpen, setInviteLinksEditorOpen] = useState(false);
  const [renameFolder, setRenameFolder] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const detailQuery = useQuery({
    queryKey: mutualPromotionFolderKeys.detail(selectedFolderId ?? "", displayCurrency),
    queryFn: () => mutualPromotionFoldersApi.get(selectedFolderId!, displayCurrency),
    enabled: Boolean(selectedFolderId),
  });
  const resourcesEnabled = formOpen || Boolean(selectedFolderId);
  const meQuery = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    enabled: resourcesEnabled,
    staleTime: 5 * 60_000,
  });
  const workspaceTimezone = meQuery.data?.workspace.timezone || "Europe/Warsaw";
  const channelsQuery = useQuery({
    queryKey: telegramChannelKeys.select({ owned: true }),
    queryFn: () => telegramChannelsApi.select({ owned: true }),
    enabled: resourcesEnabled,
  });
  const accountsQuery = useQuery({
    queryKey: accountKeys.accounts(),
    queryFn: accountsApi.list,
    enabled: resourcesEnabled,
    staleTime: 60_000,
  });
  const systemBotQuery = useQuery({
    queryKey: telegramSystemBotKeys.connection(),
    queryFn: telegramSystemBotApi.connection,
    enabled: Boolean(selectedFolderId),
    staleTime: 60_000,
    refetchOnWindowFocus: "always",
  });

  const reconcile = (folder: MutualPromotionFolderDetail, financeChanged = false) =>
    reconcileMutualPromotionFolder(queryClient, folder, financeChanged);

  const saveMutation = useMutation({
    mutationFn: async (payload: CreateMutualPromotionFolderPayload) =>
      editingFolder
        ? mutualPromotionFoldersApi.update(editingFolder.id, payload)
        : mutualPromotionFoldersApi.create(payload),
    onSuccess: async (folder) => {
      await reconcile(
        folder,
        Boolean(
          folder.participants.some((participant) => participant.expense) ||
          editingFolder?.participants.some((participant) => participant.expense),
        ),
      );
      setFormOpen(false);
      setEditingFolder(null);
      setSelectedFolderId(folder.id);
    },
  });
  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      mutualPromotionFoldersApi.updateTitle(id, { title }),
    onSuccess: async (folder) => {
      await reconcile(folder);
      setRenameFolder(null);
      setSelectedFolderId(folder.id);
    },
  });
  const closeRename = () => {
    if (renameMutation.isPending) return;
    renameMutation.reset();
    if (renameFolder) setSelectedFolderId(renameFolder.id);
    setRenameFolder(null);
  };
  const activateMutation = useMutation({
    mutationFn: async ({ folderId, expectedTotal }: { folderId: string; expectedTotal: number }) => {
      if (expectedTotal === 0) {
        return mutualPromotionFoldersApi.activate(folderId, () => undefined);
      }
      const progressId = `mutual-promotion-activation:${folderId}`;
      let successCount = 0;
      let failedCount = 0;
      let total = expectedTotal;
      setProgress({
        id: progressId,
        title: tx("Activating mutual-promotion folder"),
        current: 0,
        total,
        successCount,
        failedCount,
        message: tx("Preparing channel publications: {total}…", { total }),
        iconEmoji: "🤝",
      });
      try {
        const result = await mutualPromotionFoldersApi.activate(folderId, (item, current, streamTotal) => {
          total = streamTotal;
          if (item.status === "SCHEDULED" && item.success) successCount += 1;
          if (item.status === "FAILED") failedCount += 1;
          setProgress({
            id: progressId,
            title: tx("Activating mutual-promotion folder"),
            current,
            total,
            successCount,
            failedCount,
            message: item.message,
            iconEmoji: "🤝",
          });
        });
        setProgress({
          id: progressId,
          title: tx("Mutual-promotion folder activated"),
          current: total,
          total,
          completed: true,
          successCount: result.successCount,
          failedCount: result.failedCount,
          skippedCount: 0,
          message: tx("{done}/{total} channel publications scheduled successfully.", { done: result.successCount, total }),
          iconEmoji: "🤝",
        });
        return result;
      } catch (error) {
        setProgress({
          id: progressId,
          title: tx("Folder activation finished with errors"),
          current: successCount + failedCount,
          total,
          completed: true,
          successCount,
          failedCount: Math.max(1, failedCount),
          skippedCount: Math.max(0, total - successCount - Math.max(1, failedCount)),
          message: tx("{done} successful · {failed} failed", { done: successCount, failed: Math.max(1, failedCount) }),
          iconEmoji: "🤝",
        });
        throw error;
      }
    },
    onSuccess: ({ folder }) => reconcile(folder),
  });
  const cancelMutation = useMutation({
    mutationFn: (folderId: string) => mutualPromotionFoldersApi.cancel(folderId),
    onSuccess: (folder) => reconcile(folder),
  });
  const deleteMutation = useMutation({
    mutationFn: (folderId: string) => mutualPromotionFoldersApi.remove(folderId),
    onSuccess: async ({ id }) => {
      const deletedFolder = queryClient.getQueryData<MutualPromotionFolderDetail>(
        mutualPromotionFolderKeys.detail(id, displayCurrency),
      );
      queryClient.removeQueries({ queryKey: mutualPromotionFolderKeys.detail(id) });
      await Promise.all([
        invalidateCalendarChannels(queryClient, deletedFolder?.participants.map((participant) => participant.telegramChannelId)),
        queryClient.invalidateQueries({ queryKey: [...mutualPromotionFolderKeys.all, "list"] }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.lists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.cardLists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.trafficAttributions(),
        }),
        ...(deletedFolder?.participants.some((participant) => participant.expense)
          ? [invalidateMutualPromotionFinance(queryClient, deletedFolder)]
          : []),
      ]);
    },
  });
  const addPostMutation = useMutation({
    mutationFn: ({ folderId, payload }: { folderId: string; payload: CreateMutualPromotionPostPayload }) =>
      mutualPromotionFoldersApi.addPost(folderId, payload),
    onSuccess: (folder) => reconcile(folder),
  });
  const removePostMutation = useMutation({
    mutationFn: ({ folderId, postId }: { folderId: string; postId: string }) =>
      mutualPromotionFoldersApi.removePost(folderId, postId),
    onSuccess: (folder) => reconcile(folder),
  });
  const updatePostMutation = useMutation({
    mutationFn: ({
      folderId,
      postId,
      payload,
    }: {
      folderId: string;
      postId: string;
      payload: UpdateMutualPromotionPostPayload;
    }) => mutualPromotionFoldersApi.updatePost(folderId, postId, payload),
    onSuccess: (folder) => reconcile(folder),
  });
  const expenseMutation = useMutation({
    mutationFn: ({
      folderId,
      participantId,
      payload,
    }: {
      folderId: string;
      participantId: string;
      payload: MutualPromotionExpensePayload;
    }) => mutualPromotionFoldersApi.upsertExpense(folderId, participantId, payload),
    onSuccess: (folder) => reconcile(folder, true),
  });

  const folder = detailQuery.data?.id === selectedFolderId ? detailQuery.data : null;
  const selectedFolderTitle = flow.kind === "detail" ? flow.title : undefined;
  const mutating =
    activateMutation.isPending ||
    cancelMutation.isPending ||
    addPostMutation.isPending ||
    updatePostMutation.isPending ||
    removePostMutation.isPending ||
    expenseMutation.isPending;
  const actionError =
    activateMutation.isError ||
    cancelMutation.isError ||
    updatePostMutation.isError ||
    removePostMutation.isError ||
    expenseMutation.isError
      ? tx("The folder action could not be completed. Check its current status and try again.")
      : null;
  return (
    <>
      {formOpen && v2 && !editingFolder ? (
        <FolderWizard
          key={workspaceTimezone}
          initialDraftId={flow.kind === "create" ? flow.initialDraftId : undefined}
          timezone={workspaceTimezone}
          channels={channelsQuery.data ?? []}
          accounts={accountsQuery.data ?? []}
          resourcesLoading={meQuery.isLoading || channelsQuery.isLoading || accountsQuery.isLoading}
          resourcesError={meQuery.isError || channelsQuery.isError || accountsQuery.isError}
          onKind={onKind}
          onClose={() => {
            setFormOpen(false);
            onClose();
          }}
          onSubmit={(payload) => saveMutation.mutateAsync(payload).then(() => undefined)}
        />
      ) : formOpen ? (
        <MutualPromotionFolderFormModal
          key={`${editingFolder?.id ?? "new"}:${workspaceTimezone}`}
          open
          folder={editingFolder}
          onBack={!editingFolder ? onBack : undefined}
          initialDraftId={flow.kind === "create" && !editingFolder ? flow.initialDraftId : undefined}
          timezone={workspaceTimezone}
          channels={channelsQuery.data ?? []}
          accounts={accountsQuery.data ?? []}
          resourcesLoading={meQuery.isLoading || channelsQuery.isLoading || accountsQuery.isLoading}
          resourcesError={meQuery.isError || channelsQuery.isError || accountsQuery.isError}
          saving={saveMutation.isPending}
          onClose={() => {
            setFormOpen(false);
            setEditingFolder(null);
            onClose();
          }}
          onSubmit={(payload) => saveMutation.mutateAsync(payload).then(() => undefined)}
        />
      ) : null}

      <MutualPromotionFolderDetailSkeletonModal
        open={Boolean(selectedFolderId && !folder && (detailQuery.isLoading || detailQuery.isFetching))}
        title={selectedFolderTitle}
        onClose={onClose}
      />
      <Modal
        open={Boolean(selectedFolderId && detailQuery.isError)}
        onClose={onClose}
        title={tx("Folder unavailable")}
        size="sm"
      >
        <ErrorState text={tx("Could not load this mutual-promotion folder.")} />
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            {tx("Close")}
          </Button>
        </div>
      </Modal>
      {selectedFolderId ? (
      <MutualPromotionFolderDetailModal
        key={selectedFolderId ?? "closed"}
        open={Boolean(selectedFolderId && folder && !inviteLinksEditorOpen)}
        folder={folder}
        timezone={workspaceTimezone}
        accounts={accountsQuery.data ?? []}
        botConnected={systemBotQuery.data?.connected ?? false}
        botUsername={systemBotQuery.data?.botUsername ?? null}
        workspaceId={systemBotQuery.data?.currentWorkspaceId}
        mutating={mutating}
        actionError={actionError}
        onClose={() => {
          setInviteLinksEditorOpen(false);
          onClose();
        }}
        onEdit={!access.edit ? undefined : () => {
          if (!folder) return;
          if (folder.status !== "DRAFT") {
            setRenameFolder({ id: folder.id, title: folder.title });
            setSelectedFolderId(null);
            return;
          }
          setEditingFolder(folder);
          setSelectedFolderId(null);
          setFormOpen(true);
        }}
        onEditInviteLinks={!access.edit ? undefined : () => {
          setInviteLinksEditorOpen(true);
        }}
        onActivate={!access.schedule ? undefined : () =>
          activateMutation
            .mutateAsync({
              folderId: folder!.id,
              expectedTotal: folder!.postCount * folder!.publisherCount,
            })
            .then(() => undefined)
        }
        onCancel={!access.schedule ? undefined : () => cancelMutation.mutateAsync(folder!.id).then(() => undefined)}
        onAddPost={!access.edit ? undefined : (payload) =>
          addPostMutation.mutateAsync({ folderId: folder!.id, payload }).then(() => undefined)
        }
        onUpdatePost={!access.edit ? undefined : (postId, payload) =>
          updatePostMutation.mutateAsync({ folderId: folder!.id, postId, payload }).then(() => undefined)
        }
        onRemovePost={!access.edit ? undefined : (postId) =>
          removePostMutation.mutateAsync({ folderId: folder!.id, postId }).then(() => undefined)
        }
        onSaveExpense={!access.expense ? undefined : (participantId, payload) =>
          expenseMutation.mutateAsync({ folderId: folder!.id, participantId, payload }).then(() => undefined)
        }
      />
      ) : null}
      <Modal
        open={Boolean(renameFolder)}
        onClose={closeRename}
        title={tx("Rename folder")}
        size="sm"
        loading={renameMutation.isPending}
      >
        <FormField label={tx("Folder title")} required>
          <Input
            autoFocus
            aria-label={tx("Folder title")}
            value={renameFolder?.title ?? ""}
            onChange={(event) =>
              setRenameFolder((current) => (current ? { ...current, title: event.target.value } : current))
            }
          />
        </FormField>
        <p className="mt-2 text-xs text-neutral-500">
          {tx("This only changes the name. Publications, participants, expenses and invitation statistics stay unchanged.")}
        </p>
        {renameMutation.isError ? <FormError message={tx("Could not rename the folder.")} /> : null}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={closeRename} disabled={renameMutation.isPending}>
            {tx("Cancel")}
          </Button>
          <Button
            type="button"
            loading={renameMutation.isPending}
            disabled={!renameFolder?.title.trim()}
            onClick={() => {
              if (!renameFolder) return;
              renameMutation.mutate(renameFolder);
            }}
          >
            {tx("Save name")}
          </Button>
        </div>
      </Modal>
      {inviteLinksEditorOpen ? (
        <MutualPromotionInviteLinksEditor
          folder={folder}
          open
          onClose={() => setInviteLinksEditorOpen(false)}
          onSaved={reconcile}
        />
      ) : null}
      {flow.kind === "delete" ? (
        <Modal
          open
          title={tx("Delete folder")}
          onClose={() => {
            if (!deleteMutation.isPending) onClose();
          }}
          size="sm"
          loading={deleteMutation.isPending}
        >
          <p className="text-sm text-neutral-300">{tx("Delete {title}?", { title: flow.title })}</p>
          <p className="mt-2 text-sm text-amber-300">
            {tx("Published and scheduled Telegram copies will be removed first.")}
          </p>
          {deleteMutation.isError ? <FormError message={tx("Could not delete the folder.")} /> : null}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" disabled={deleteMutation.isPending} onClick={onClose}>
              {tx("Cancel")}
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(flow.folderId, { onSuccess: onClose })}
            >
              {tx("Delete folder")}
            </Button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
