"use client";

import { renderSavedTelegramMessageTemplate } from "./render-saved-telegram-message-template";

import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  EllipsisVertical,
  MessagesSquare,
  Pencil,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import type {
  TelegramChannelMessageTemplate,
  TelegramMessageTemplateScopeMode,
} from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import {
  Button,
  Card,
  ConfirmDeleteModal,
  ErrorState,
  LoadingState,
  Modal,
  ModalBackButton,
} from "@/components/ui/primitives";
import {
  telegramChannelMessageTemplatesApi,
  telegramMessageTemplateKeys,
} from "@/lib/features/telegram/telegram-channel-message-templates-api";
import {
  normalizeTelegramChannelMessageTemplateDraft,
  emptyTelegramMessageTemplatePayload,
  DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON,
  TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE,
  type TelegramChannelMessageTemplateDraftForm,
} from "./telegram-channel-message-template-draft";
import { TelegramChannelMessageTemplateEditor } from "./telegram-channel-message-template-editor";
import {
  useMessageTemplateText,
  type MessageTemplateText,
} from "./use-message-template-text";
import { telegramSystemBotApi } from "@/lib/api";
import { useAppToast } from "@/providers/toast-provider";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import {
  selectedWorkspaceDraftScope,
  type WorkspaceDraftPreview,
  type WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";

type EditorState = {
  initial?:
    | TelegramChannelMessageTemplate
    | WorkspaceFormDraft<TelegramChannelMessageTemplateDraftForm>
    | TelegramChannelMessageTemplateDraftForm;
};

type DeleteTarget = { kind: "saved"; id: string; name: string };

type TemplateScope = {
  scopeMode: TelegramMessageTemplateScopeMode;
  networkId?: string | null;
  channelIds: string[];
};

export function TelegramChannelMessageTemplatesModal({
  channels,
  networks,
  onClose,
}: {
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const text = useMessageTemplateText();
  const { say } = text;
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
  // The editor's buttons live in the window footer, so they stay at the bottom
  // edge on every tab and width instead of floating over the preview.
  const [editorFooter, setEditorFooter] = useState<HTMLElement | null>(null);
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
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={say(
          editor ? "messageTemplates.title.editor" : "messageTemplates.title.list",
        )}
        titleIcon={<MessagesSquare size={19} aria-hidden="true" />}
        size="xl"
        footer={
          editor ? (
            <div
              ref={setEditorFooter}
              data-template-editor-footer
              className="flex flex-wrap justify-end gap-2"
            />
          ) : undefined
        }
        leadingHeaderAction={editor ? (
          <ModalBackButton
            label={say("messageTemplates.back")}
            onClick={() => {
              modalDrafts.showDraftPicker();
              setEditor(null);
            }}
          />
        ) : undefined}
      >
        {editor ? (
          <TelegramChannelMessageTemplateEditor
            channels={channels}
            networks={networks}
            initial={editor.initial}
            footerHost={editorFooter}
            onDraftChange={updateLocalDraft}
            onClearDraft={modalDrafts.clearCurrentDraft}
            onSaved={() => setEditor(null)}
          />
        ) : (
          <div className="space-y-4">
            <ModalDraftPicker
              drafts={modalDrafts.pendingDrafts}
              onContinue={modalDrafts.continueDraft}
              onDelete={modalDrafts.deleteDraft}
              onCreateNew={startNewTemplate}
            />
            <section>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-neutral-200">
                  {say("messageTemplates.saved")}
                </h3>
                <Button type="button" onClick={startNewTemplate}>
                  <Plus size={16} /> {say("messageTemplates.new")}
                </Button>
              </div>
              {templates.isLoading ? <LoadingState /> : null}
              {templates.isError ? (
                <ErrorState text={say("messageTemplates.loadFailed")} />
              ) : null}
              {!templates.isLoading && !templates.data?.length ? (
                <Card className="text-sm text-neutral-400">
                  {say("messageTemplates.empty")}
                </Card>
              ) : null}
              <div className="grid gap-1.5 md:grid-cols-2">
                {templates.data?.map((template) => {
                  const name =
                    template.title || say("messageTemplates.untitled");
                  return (
                    <div
                      key={template.id}
                      data-template-row
                      className="flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900 py-1 pl-3 pr-1"
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                        onClick={() => setEditor({ initial: template })}
                      >
                        <IconAvatar
                          icon={
                            template.iconPresentation ||
                            DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON
                          }
                          label={name}
                          size="xs"
                          decorative
                          plain
                        />
                        <span className="min-w-0 truncate font-medium text-white">
                          {name}
                        </span>
                        <span className="shrink-0 truncate text-xs text-neutral-400">
                          {scopeSummary(template, channels, networks, text)}
                        </span>
                      </button>
                      <TemplateActions
                        name={name}
                        text={text}
                        open={openTemplateActionsId === template.id}
                        onOpenChange={(open) =>
                          setOpenTemplateActionsId(open ? template.id : null)
                        }
                        sending={sendSaved.isPending}
                        deleting={removeSaved.isPending}
                        onSend={() => sendSaved.mutate(template)}
                        onEdit={() => setEditor({ initial: template })}
                        onDuplicate={() => duplicateTemplate(template)}
                        onDelete={() =>
                          setDeleteTarget({
                            kind: "saved",
                            id: template.id,
                            name,
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </Modal>
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        entityName={deleteTarget?.name ?? ""}
        description={say("messageTemplates.deleteDescription")}
        onConfirm={() => {
          if (!deleteTarget) return;
          return removeSaved.mutateAsync(deleteTarget.id);
        }}
      />
    </>
  );
}

function TemplateActions({
  name,
  text: { say },
  open,
  onOpenChange,
  sending,
  deleting,
  onSend,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  name: string;
  text: MessageTemplateText;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sending: boolean;
  deleting: boolean;
  onSend: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismissiblePopover({
    open,
    onDismiss: () => onOpenChange(false),
    triggerRef,
    contentRef: menuRef,
  });
  const toggle = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 176;
      const menuHeight = 184;
      const viewportPadding = 8;
      setPosition({
        // The menu lives in document.body, rather than inside the modal, so it
        // cannot be cropped by a modal/card overflow boundary.  Its top edge is
        // calculated directly above the trigger — no translate transform whose
        // containing block can change with the modal layout.
        top: Math.max(viewportPadding, rect.top - menuHeight - viewportPadding),
        left: Math.max(
          viewportPadding,
          Math.min(
            window.innerWidth - menuWidth - viewportPadding,
            rect.right - menuWidth,
          ),
        ),
      });
    }
    onOpenChange(!open);
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={say("messageTemplates.actions.menu", { name })}
        aria-expanded={open}
        onClick={toggle}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-300 hover:bg-neutral-800"
      >
        <EllipsisVertical size={18} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="fixed z-[300] w-44 space-y-1 rounded-lg border border-neutral-700 bg-neutral-900 p-1 shadow-xl"
            style={position}
          >
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.send", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              disabled={sending}
              onClick={() => {
                onOpenChange(false);
                onSend();
              }}
            >
              <Send size={16} /> {say("messageTemplates.actions.sendShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.edit", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              onClick={() => {
                onOpenChange(false);
                onEdit();
              }}
            >
              <Pencil size={16} /> {say("messageTemplates.actions.editShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.duplicate", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              onClick={() => {
                onOpenChange(false);
                onDuplicate();
              }}
            >
              <Copy size={16} /> {say("messageTemplates.actions.duplicateShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.delete", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm text-rose-300 hover:bg-rose-950"
              disabled={deleting}
              onClick={() => {
                onOpenChange(false);
                onDelete();
              }}
            >
              <Trash2 size={16} /> {say("messageTemplates.actions.deleteShort")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Where the template goes: its network, or how many channels it lists. */
function scopeSummary(
  scope: TemplateScope,
  channels: TelegramChannel[],
  networks: TelegramChannelNetwork[],
  text: MessageTemplateText,
) {
  const network =
    scope.scopeMode === "NETWORK"
      ? scope.networkId
        ? networks.find((item) => item.id === scope.networkId)
        : networks.find((item) => item.isSystem)
      : null;
  if (network)
    return text.say("messageTemplates.scope.network", { name: network.name });
  const known = new Set(channels.map((channel) => channel.id));
  return text.channelCount(
    scope.channelIds.filter((id) => known.has(id)).length,
  );
}
