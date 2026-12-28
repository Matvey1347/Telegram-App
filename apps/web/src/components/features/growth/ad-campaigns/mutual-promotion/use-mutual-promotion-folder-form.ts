"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { MutualPromotionFolderDetail } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { mutualPromotionFolderKeys } from "@/lib/query-keys";
import {
  emptyFolderDraft,
  folderDetailToDraft,
  folderDraftInstants,
  normalizeFolderDraft,
  resolveFolderDraftTitle,
  type FolderDraft,
} from "./mutual-promotion-form-types";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { promotionDraftNamespace } from "../promotion-draft-namespace";
import { useUiText } from "@/i18n/ui-text";

/** Draft, invite links and defaults of the folder form, shared by the classic window and the v2 steps. */
export function useMutualPromotionFolderForm({ open, folder, timezone, initialDraftId }: {
  open: boolean;
  folder: MutualPromotionFolderDetail | null;
  timezone: string;
  initialDraftId?: string | null;
}) {
  const tx = useUiText();
  const [draft, setDraft] = useState<FolderDraft>(() =>
    folder ? folderDetailToDraft(folder, timezone) : emptyFolderDraft(timezone),
  );
  const [error, setError] = useState<string | null>(null);
  const createInitialDraft = useCallback(
    () =>
      folder
        ? folderDetailToDraft(folder, timezone)
        : emptyFolderDraft(timezone),
    [folder, timezone],
  );
  const restoreDraft = useCallback((value: FolderDraft) => {
    setDraft(value);
    setError(null);
  }, []);
  const isMeaningfulDraft = useCallback(
    (value: FolderDraft) =>
      JSON.stringify(value) !== JSON.stringify(createInitialDraft()),
    [createInitialDraft],
  );
  const modalDrafts = useWorkspaceModalDrafts<FolderDraft>({
    namespace: folder
      ? `mutual-promotion-folder:edit:${folder.id}:draft`
      : promotionDraftNamespace("FOLDER"),
    workspaceId: selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    initialDraftId,
    open,
    enabled: true,
    value: draft,
    createInitialValue: createInitialDraft,
    normalize: normalizeFolderDraft,
    onRestore: restoreDraft,
    isMeaningful: isMeaningfulDraft,
    previewFor: (value) => ({
      title: value.title.trim() || tx("Unfinished mutual-promotion draft"),
    }),
  });

  const updateDraft = useCallback((next: FolderDraft) => {
    setDraft(next);
  }, []);

  const instants = useMemo(
    () => folderDraftInstants(draft, timezone),
    [draft, timezone],
  );
  const titlePreview = useMemo(() => resolveFolderDraftTitle(draft), [draft]);
  const channelIds = useMemo(
    () => draft.participants.map((participant) => participant.channelId).sort(),
    [draft.participants],
  );
  const inviteOptionsRequestKey = JSON.stringify({
    folderId: folder?.id ?? null,
    channelIds,
    ...instants,
  });
  const [requestedInviteOptionsKey, setRequestedInviteOptionsKey] =
    useState("");
  const initialInviteLinksQuery = useQuery({
    queryKey: mutualPromotionFolderKeys.inviteOptions({
      folderId: folder?.id,
      channelIds,
      ...instants,
      initial: true,
    }),
    queryFn: () =>
      mutualPromotionFoldersApi.inviteLinkOptions({
        folderId: folder?.id,
        channelIds,
        ...instants,
        initial: true,
      }),
    enabled: open && channelIds.length > 0 && Boolean(instants.endsAt),
    staleTime: 30_000,
  });
  const inviteLinksQuery = useQuery({
    queryKey: mutualPromotionFolderKeys.inviteOptions({
      folderId: folder?.id,
      channelIds,
      ...instants,
    }),
    queryFn: () =>
      mutualPromotionFoldersApi.inviteLinkOptions({
        folderId: folder?.id,
        channelIds,
        ...instants,
      }),
    enabled:
      open &&
      channelIds.length > 0 &&
      Boolean(instants.endsAt) &&
      requestedInviteOptionsKey === inviteOptionsRequestKey,
    // Reopening the editor can reuse its recent availability read. Registering
    // a new link below explicitly refetches this query after the mutation.
    staleTime: 30_000,
  });
  const registerInviteLink = useMutation({
    mutationFn: ({ channelId, url }: { channelId: string; url: string }) =>
      telegramChannelsApi.registerInviteLink(channelId, url),
    onSuccess: async (link, { channelId }) => {
      await inviteLinksQuery.refetch();
      setDraft((current) => ({
        ...current,
        participants: current.participants.map((participant) =>
          participant.channelId === channelId
            ? { ...participant, inviteLinkId: link.id }
            : participant,
        ),
      }));
      setError("");
    },
    onError: () =>
      setError(
        tx("This invite link could not be verified for the selected channel."),
      ),
  });

  const resolvedParticipants = useMemo(() => {
    const defaults = initialInviteLinksQuery.data;
    if (!defaults?.length) return draft.participants;
    return draft.participants.map((participant) => {
      if (participant.inviteLinkId) return participant;
      const defaultLink = defaults.find(
        (link) =>
          link.telegramChannelId === participant.channelId && link.available,
      );
      if (!defaultLink) return participant;
      return { ...participant, inviteLinkId: defaultLink.id };
    });
  }, [draft.participants, initialInviteLinksQuery.data]);
  const resolvedDraft = useMemo(
    () => ({ ...draft, participants: resolvedParticipants }),
    [draft, resolvedParticipants],
  );
  const allPaid =
    resolvedParticipants.length > 0 &&
    (draft.bulkExpense.enabled ||
      resolvedParticipants.every((participant) => participant.role === "PAID"));

  return {
    draft,
    updateDraft,
    error,
    setError,
    isMeaningfulDraft,
    modalDrafts,
    instants,
    titlePreview,
    allPaid,
    resolvedDraft,
    inviteLinksQuery,
    initialInviteLinksQuery,
    allLinksRequested: requestedInviteOptionsKey === inviteOptionsRequestKey,
    requestAllLinks: () => setRequestedInviteOptionsKey(inviteOptionsRequestKey),
    registerInviteLink,
  };
}
