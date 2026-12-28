"use client";

import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import {
  telegramChannelMessageTemplatesApi,
  telegramMessageTemplateKeys,
} from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { telegramSystemBotApi } from "@/lib/api";
import { useAppToast } from "@/providers/toast-provider";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import {
  selectedWorkspaceDraftScope,
  type WorkspaceDraftPreview,
  type WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";
import { renderSavedTelegramMessageTemplate } from "./render-saved-telegram-message-template";
import {
  normalizeTelegramChannelMessageTemplateDraft,
  emptyTelegramMessageTemplatePayload,
  TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE,
  type TelegramChannelMessageTemplateDraftForm,
} from "./telegram-channel-message-template-draft";
import { useMessageTemplateText } from "./use-message-template-text";

type EditorState = {
  initial?:
    | TelegramChannelMessageTemplate
    | WorkspaceFormDraft<TelegramChannelMessageTemplateDraftForm>
    | TelegramChannelMessageTemplateDraftForm;
};

type DeleteTarget = { id: string; name: string };

/** Everything the saved-message window does; each design draws it its own way. */
export function useMessageTemplatesWindow() {
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const { say } = useMessageTemplateText();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [localDraft, setLocalDraft] =
    useState<TelegramChannelMessageTemplateDraftForm>(() => ({
      payload: emptyTelegramMessageTemplatePayload(),
      savedTemplateId: null,
    }));
  const [draftPreview, setDraftPreview] = useState<
    WorkspaceDraftPreview | undefined
  >();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [openTemplateActionsId, setOpenTemplateActionsId] = useState<
    string | null
  >(null);
  const editingSavedTemplate = Boolean(
    editor?.initial &&
    !("form" in editor.initial) &&
    !("payload" in editor.initial),
  );
  const templates = useQuery({
    queryKey: telegramMessageTemplateKeys.list(),
    queryFn: telegramChannelMessageTemplatesApi.list,
  });
  const restoreDraft = useCallback(
    (
      value: TelegramChannelMessageTemplateDraftForm,
      draft?: WorkspaceFormDraft<TelegramChannelMessageTemplateDraftForm>,
    ) => {
      setLocalDraft(value);
      setDraftPreview(draft?.preview);
      if (draft) setEditor({ initial: draft });
    },
    [],
  );
  const modalDrafts =
    useWorkspaceModalDrafts<TelegramChannelMessageTemplateDraftForm>({
      namespace: TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE,
      workspaceId: selectedWorkspaceDraftScope(),
      schemaVersion: 1,
      open: true,
      enabled: !editingSavedTemplate,
      value: localDraft,
      preview: draftPreview,
      createInitialValue: () => ({
        payload: emptyTelegramMessageTemplatePayload(),
        savedTemplateId: null,
      }),
      normalize: normalizeTelegramChannelMessageTemplateDraft,
      onRestore: restoreDraft,
      isMeaningful: (draft) =>
        JSON.stringify(draft.payload) !==
        JSON.stringify(emptyTelegramMessageTemplatePayload()),
    });
  const updateLocalDraft = useCallback(
    (
      value: TelegramChannelMessageTemplateDraftForm,
      preview: WorkspaceDraftPreview,
    ) => {
      setLocalDraft(value);
      setDraftPreview(preview);
    },
    [],
  );
  const removeSaved = useMutation({
    mutationFn: telegramChannelMessageTemplatesApi.remove,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: telegramMessageTemplateKeys.all,
      }),
  });
  const sendSaved = useMutation({
    mutationFn: async (template: TelegramChannelMessageTemplate) => {
      const text = await renderSavedTelegramMessageTemplate(template);
      return telegramSystemBotApi.sendPostPreview({
        title: template.title || say("messageTemplates.previewTitle"),
        text,
        imageUrls: [],
        buttonRows: [],
      });
    },
    onSuccess: () => pushToast(say("messageTemplates.sent"), "success"),
    onError: () => pushToast(say("messageTemplates.sendFailed"), "error"),
  });
  const duplicateTemplate = (template: TelegramChannelMessageTemplate) => {
    const duplicatedTitle = template.title
      ? say("messageTemplates.copyTitle", { title: template.title })
      : say("messageTemplates.copyUntitled");
    const form: TelegramChannelMessageTemplateDraftForm & {
      iconPresentation?: TelegramChannelMessageTemplate["iconPresentation"];
    } = {
      payload: {
        title: duplicatedTitle,
        iconId: template.iconId,
        scopeMode: template.scopeMode,
        networkId: template.networkId,
        channelIds: template.channelIds,
        groupChannels: template.groupChannels,
        groupMode: template.groupMode,
        channelGroupLabels: template.channelGroupLabels,
        channelGroupHeaderTemplate: template.channelGroupHeaderTemplate,
        introText: template.introText,
        audienceSummaryTemplate: template.audienceSummaryTemplate,
        outroText: template.outroText,
        bodyTemplate: template.bodyTemplate,
        overrideInviteLinks: template.overrideInviteLinks,
        inviteLinkOverrides: template.inviteLinkOverrides,
        excludedProductNames: template.excludedProductNames,
        showProductViews: template.showProductViews,
        viewProductNames: template.viewProductNames,
        showTotalViews: template.showTotalViews,
        viewsEmoji: template.viewsEmoji,
        totalViewsLabel: template.totalViewsLabel,
        viewsRounding: template.viewsRounding,
        priceRounding: template.priceRounding,
        productNameOverrides: template.productNameOverrides,
        bundleOfferEnabled: template.bundleOfferEnabled,
        bundleDiscountPercent: template.bundleDiscountPercent,
        bundleBasePriceOverrides: template.bundleBasePriceOverrides,
        bundleOfferTemplate: template.bundleOfferTemplate,
      },
      savedTemplateId: null,
      // Keep the resolved representation for the editor's first paint. The
      // picker can still refetch by iconId, but that must not leave an edited
      // duplicate looking as though it has no emoji.
      iconPresentation: template.iconPresentation ?? null,
    };
    setLocalDraft(form);
    setDraftPreview({
      title: duplicatedTitle,
      icon: template.iconPresentation ?? null,
      badge: say("messageTemplates.localDraft"),
    });
    setEditor({ initial: form });
  };
  const startNewTemplate = () => {
    modalDrafts.createNewDraft();
    setEditor({});
  };
  /** What the "⋯" menu of one template needs, whatever its button looks like. */
  const actionsOf = (template: TelegramChannelMessageTemplate) => ({
    open: openTemplateActionsId === template.id,
    onOpenChange: (open: boolean) =>
      setOpenTemplateActionsId(open ? template.id : null),
    sending: sendSaved.isPending,
    deleting: removeSaved.isPending,
    onSend: () => sendSaved.mutate(template),
    onEdit: () => setEditor({ initial: template }),
    onDuplicate: () => duplicateTemplate(template),
    onDelete: () =>
      setDeleteTarget({
        id: template.id,
        name: template.title || say("messageTemplates.untitled"),
      }),
  });
  return {
    editor,
    templates,
    actionsOf,
    openTemplate: (template: TelegramChannelMessageTemplate) =>
      setEditor({ initial: template }),
    backToList: () => {
      modalDrafts.showDraftPicker();
      setEditor(null);
    },
    draftPicker: {
      drafts: modalDrafts.pendingDrafts,
      onContinue: modalDrafts.continueDraft,
      onDelete: modalDrafts.deleteDraft,
      onCreateNew: startNewTemplate,
    },
    editorProps: {
      initial: editor?.initial,
      onDraftChange: updateLocalDraft,
      onClearDraft: modalDrafts.clearCurrentDraft,
      onSaved: () => setEditor(null),
    },
    deleteTarget,
    cancelDelete: () => setDeleteTarget(null),
    confirmDelete: () =>
      deleteTarget ? removeSaved.mutateAsync(deleteTarget.id) : undefined,
  };
}

export type MessageTemplatesWindow = ReturnType<
  typeof useMessageTemplatesWindow
>;
