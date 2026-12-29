"use client";

import colors from "@/components/chat/telegram-chat-colors.module.css";
import layout from "./crm-inbox.module.css";
import { useCopilotText } from "./copilot/copilot-copy";

import { forwardRef, useImperativeHandle, useState, type ReactNode } from "react";
import { CrmMessageTemplatePicker, crmTemplateToken } from "./crm-message-template-picker";
import { CrmCompactEditor } from "./crm-compact-editor";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { Send } from "lucide-react";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { Button, Modal } from "@/components/ui/primitives";
import { CrmExpandedMessageEditor, CrmInlineMessageEditor, type CrmInlineEdit } from "./crm-message-editor";

import type {
  CrmCopilotDraft,
  CrmCopilotSendApproval,
} from "@telegram-system/shared";
import {
  approvedComposerDraft,
  candidateComposerDraft,
  composerAiChanged,
  emptyComposerDraft as emptyDraft,
  normalizeComposerDraft as normalizeDraft,
  type ComposerDraft,
} from "./crm-composer-draft";
import { useUiText } from "@/i18n/ui-text";
export type CrmComposerApprovalSource = { text: string; aiDraftId: string };

export type CrmMessageComposerHandle = {
  clearSent: (key: string) => void;
  insertCandidate: (draft: CrmCopilotDraft) => void;
  insertApproved: (draft: CrmCopilotDraft, expected?: CrmComposerApprovalSource) => void;
  text: () => string;
  replaceText: (original: string, corrected: string) => boolean;
};

export const CrmMessageComposer = forwardRef<
  CrmMessageComposerHandle,
  {
    workspaceId: string;
    conversationId: string;
    sending: boolean;
    alwaysShowSend?: boolean;
    context?: ReactNode;
    edit?: CrmInlineEdit;
    extraControls?: (hasText: boolean) => ReactNode;
    disabled?: boolean;
    onSend: (
      text: string,
      key: string,
      ai?: CrmCopilotSendApproval,
    ) => Promise<boolean>;
    onReviewAiEdit?: (id: string, text: string) => void;
  }
>(function CrmMessageComposer(
  {
    workspaceId,
    conversationId,
    sending,
    alwaysShowSend = false,
    context,
    edit,
    extraControls,
    disabled = false,
    onSend,
    onReviewAiEdit,
  },
  ref,
) {
  const tx = useUiText();
  const t = useCopilotText();
  const crmCopy = useCrmSalesCopy();
  const [value, setValue] = useState<ComposerDraft>(emptyDraft);
  const [pendingInsert, setPendingInsert] = useState<ComposerDraft | null>(
    null,
  );
  const [editorOpen, setEditorOpen] = useState(false);
  const [dismissedTemplateText, setDismissedTemplateText] = useState<string | null>(null);
  const { clearMatchingSingleDraft } = useWorkspaceModalDrafts({
    namespace: `crm-message:${conversationId}`,
    workspaceId,
    open: true,
    enabled: true,
    value,
    createInitialValue: emptyDraft,
    schemaVersion: 1,
    singleDraft: true,
    normalize: normalizeDraft,
    onRestore: setValue,
    isMeaningful: (draft) => Boolean(draft.text.trim()),
  });
  const clearSent = (key: string) => clearMatchingSingleDraft((draft) =>
    draft.key === key && !composerAiChanged(draft),
  );
  const insert = (draft: ComposerDraft) => {
    setValue(draft);
    setPendingInsert(null);
  };
  const templateToken = !edit && !disabled && !sending && dismissedTemplateText !== value.text ? crmTemplateToken(value.text) : undefined;
  const dirtyAi = composerAiChanged(value);
  const updateText = (text: string) => setValue((current) => text === "" ? emptyDraft() : ({
    ...current, text,
    key: current.ai ? `ai:${current.ai.aiDraftId}:${current.ai.aiDraftRevision}` : crypto.randomUUID(),
  }));
  useImperativeHandle(ref, () => ({
    text: () => value.text,
    replaceText: (original, corrected) => {
      if (sending || value.text !== original) return false;
      updateText(corrected);
      return true;
    },
    insertCandidate: (draft) => {
      const next = candidateComposerDraft(draft);
      if (!next || sending || edit) return;
      insert(next);
    },
    insertApproved: (draft, expected) => {
      const next = approvedComposerDraft(draft);
      if (!next || sending) return;
      const canReplace = expected
        ? value.text === expected.text && value.ai?.aiDraftId === expected.aiDraftId && draft.id === expected.aiDraftId
        : !value.text.trim();
      if (!canReplace || edit) setPendingInsert(next);
      else insert(next);
    },
    clearSent,
  }));
  const submit = async () => {
    if (
      disabled ||
      sending ||
      dirtyAi ||
      templateToken !== undefined ||
      !value.text.trim() ||
      value.text.length > 4096
    )
      return;
    const key = value.key || crypto.randomUUID();
    if (!value.key) setValue({ ...value, key });
    if (
      await (value.ai
        ? onSend(value.text, key, {
            aiDraftId: value.ai.aiDraftId,
            aiDraftRevision: value.ai.aiDraftRevision,
          })
        : onSend(value.text, key))
    ) {
      clearSent(key);
    }
  };
  const chromeClass = `shrink-0 border-t px-2 pb-[max(0.5rem,var(--chat-safe-bottom,env(safe-area-inset-bottom)))] pt-2 md:px-3 ${colors.chrome}`;
  if (edit) return <div className={chromeClass}>
    <CrmInlineMessageEditor key={edit.messageId} edit={edit} disabled={disabled || sending} />
  </div>;
  return (
    <div role="group" aria-label={tx("Message composer")} data-crm-composer className={`shrink-0 border-t px-2 pb-[max(0.5rem,var(--chat-safe-bottom,env(safe-area-inset-bottom)))] pt-2 md:px-3 ${layout.crmComposer} ${colors.chrome} ${colors.glass}`}>
      {context}
      <div onKeyDown={(event) => {
        if (event.key === "Escape" && templateToken !== undefined) {
          event.stopPropagation();
          setDismissedTemplateText(value.text);
        }
      }}>
        {templateToken !== undefined && (
          <CrmMessageTemplatePicker key={value.text} text={value.text} token={templateToken} onInsert={(original, text) => {
            setValue((current) => current.text !== original ? current : ({
              ...current,
              text,
              key: current.ai ? current.key : crypto.randomUUID(),
            }));
          }} />
        )}
        <CrmCompactEditor className={layout.crmComposerRow} value={value.text} dataAttribute="data-crm-composer-row" onChange={updateText} disabled={sending || disabled} onSubmit={() => void submit()} onExpand={() => setEditorOpen(true)}
          leading={extraControls?.(Boolean(value.text))}
          trailing={alwaysShowSend || value.text ? <button type="button" className="order-3 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-500 text-white hover:bg-sky-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40" aria-label={tx("Send message")} title={tx("Send message")} disabled={disabled || sending || dirtyAi || templateToken !== undefined || !value.text.trim() || value.text.length > 4096} onClick={() => void submit()}><Send size={18} aria-hidden /></button> : null} />
        <CrmExpandedMessageEditor open={editorOpen} value={value.text} onChange={updateText}
          disabled={sending || disabled} onClose={() => setEditorOpen(false)} />
      </div>
      {value.ai ? (
        <div className="flex flex-wrap items-center gap-2 px-2 py-1 text-xs text-[color:var(--chat-source)]">
          <span>
            {value.ai.requiresApproval
              ? crmCopy("crmThread.reviewAiDraft")
              : dirtyAi
                ? crmCopy("crmThread.reviewAiChanges")
                : crmCopy("crmThread.approvedAiDraft")}
          </span>
          {dirtyAi && onReviewAiEdit ? (
            <Button
              variant="secondary"
              disabled={sending}
              onClick={() => onReviewAiEdit(value.ai!.aiDraftId, value.text)}
            >
              {t(tx("Review edited AI text"))}
            </Button>
          ) : null}
        </div>
      ) : null}
      <Modal
        open={!!pendingInsert}
        onClose={() => setPendingInsert(null)}
        title={t(tx("Insert approved AI text?"))}
        size="sm"
      >
        <p className="mb-4 text-sm text-neutral-300">
          {t(tx("Replace the current draft with the approved AI text?"))}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => pendingInsert && insert(pendingInsert)}>
            {t(tx("Replace message draft"))}
          </Button>
          <Button variant="secondary" onClick={() => setPendingInsert(null)}>
            {t(tx("Keep current draft"))}
          </Button>
        </div>
      </Modal>
      {value.text.length > 4096 ? (
        <p role="alert" className="text-xs text-rose-300">
          {tx("Telegram messages can contain at most 4096 characters.")}
        </p>
      ) : null}
    </div>
  );
});
