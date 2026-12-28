"use client";

import type { ComponentProps } from "react";
import type { WorkspaceFormDraft } from "@/lib/workspace-modal-drafts";
import { ModalDraftPicker } from "./modal-draft-picker";
import { Modal } from "./primitives";

/**
 * A modal whose body is the saved-draft picker until the user resumes a draft
 * or starts a new one. The draft session stays with the feature
 * (`useWorkspaceModalDrafts`); pass no drafts to show the form, e.g. on edit.
 */
export function DraftModalScaffold<T>({
  drafts,
  draftTitleFor,
  onContinueDraft,
  onDeleteDraft,
  onCreateDraft,
  draftPickerRu,
  children,
  ...modalProps
}: ComponentProps<typeof Modal> & {
  drafts: WorkspaceFormDraft<T>[];
  draftTitleFor: (form: T) => string;
  onContinueDraft: (draft: WorkspaceFormDraft<T>) => void;
  onDeleteDraft: (draft: WorkspaceFormDraft<T>) => void;
  onCreateDraft: () => void;
  draftPickerRu?: boolean;
}) {
  return (
    <Modal {...modalProps}>
      {drafts.length ? (
        <ModalDraftPicker
          drafts={drafts}
          ru={draftPickerRu}
          titleFor={draftTitleFor}
          onContinue={onContinueDraft}
          onDelete={onDeleteDraft}
          onCreateNew={onCreateDraft}
        />
      ) : (
        children
      )}
    </Modal>
  );
}
