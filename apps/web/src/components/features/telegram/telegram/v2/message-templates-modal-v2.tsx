"use client";

import { useState } from "react";
import { EllipsisVertical } from "lucide-react";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { MessageTemplateActions } from "../message-template-actions";
import { MessageTemplatesFrame } from "../message-templates-frame";
import { TelegramChannelMessageTemplateEditor } from "../telegram-channel-message-template-editor";
import type { MessageTemplatesModalProps } from "../telegram-channel-message-templates-modal";
import { useMessageTemplatesWindow } from "../use-message-templates-window";
import { useMessageTemplateEditorLookV2 } from "./message-template-editor-look-v2";
import { MessageTemplateListV2 } from "./message-template-list-v2";

/** Saved messages of the new design: the list and the editor in one window. */
export function MessageTemplatesModalV2({
  channels,
  networks,
  onClose,
}: MessageTemplatesModalProps) {
  const state = useMessageTemplatesWindow();
  const look = useMessageTemplateEditorLookV2();
  // The editor's buttons live in the window footer, so they stay at the bottom
  // edge on every tab and width instead of floating over the preview.
  const [editorFooter, setEditorFooter] = useState<HTMLElement | null>(null);
  return (
    <MessageTemplatesFrame
      state={state}
      onClose={onClose}
      size={state.editor ? "xl" : "sm"}
      footer={
        state.editor ? (
          <div
            ref={setEditorFooter}
            className="flex flex-wrap justify-end gap-2"
          />
        ) : undefined
      }
    >
      {state.editor ? (
        <TelegramChannelMessageTemplateEditor
          {...state.editorProps}
          channels={channels}
          networks={networks}
          look={look}
          footerHost={editorFooter}
        />
      ) : (
        <div className="space-y-4">
          <ModalDraftPicker {...state.draftPicker} />
          <MessageTemplateListV2
            templates={state.templates.data}
            loading={state.templates.isLoading}
            failed={state.templates.isError}
            channels={channels}
            networks={networks}
            onCreate={state.draftPicker.onCreateNew}
            onOpen={state.openTemplate}
            renderActions={(template, name) => (
              <MessageTemplateActions
                {...state.actionsOf(template)}
                name={name}
                triggerClassName="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-300 hover:bg-neutral-800"
                triggerIcon={<EllipsisVertical size={18} aria-hidden="true" />}
              />
            )}
          />
        </div>
      )}
    </MessageTemplatesFrame>
  );
}
