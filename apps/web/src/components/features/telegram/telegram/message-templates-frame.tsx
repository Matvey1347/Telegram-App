"use client";

import type { ReactNode } from "react";
import { MessagesSquare } from "lucide-react";
import {
  ConfirmDeleteModal,
  Modal,
  ModalBackButton,
} from "@/components/ui/primitives";
import { useMessageTemplateText } from "./use-message-template-text";
import type { MessageTemplatesWindow } from "./use-message-templates-window";
import { useUiText } from "@/i18n/ui-text";

/** The window around the template list and the editor, with its delete dialog. */
export function MessageTemplatesFrame({
  state,
  onClose,
  footer,
  size = "xl",
  children,
}: {
  state: MessageTemplatesWindow;
  onClose: () => void;
  footer?: ReactNode;
  size?: "sm" | "xl";
  children: ReactNode;
}) {
  const tx = useUiText();
  const { say } = useMessageTemplateText();
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={say(
          state.editor
            ? "messageTemplates.title.editor"
            : "messageTemplates.title.list",
        )}
        titleIcon={<MessagesSquare size={19} aria-hidden="true" />}
        size={size}
        footer={footer}
        leadingHeaderAction={
          state.editor ? (
            <ModalBackButton
              label={say("messageTemplates.back")}
              onClick={state.backToList}
            />
          ) : undefined
        }
      >
        {children}
      </Modal>
      <ConfirmDeleteModal
        open={Boolean(state.deleteTarget)}
        onClose={state.cancelDelete}
        entityName={state.deleteTarget?.name ?? ""}
        description={tx("The template will be permanently removed from this workspace.")}
        onConfirm={state.confirmDelete}
      />
    </>
  );
}
