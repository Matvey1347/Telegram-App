"use client";

import { LoadingState } from "@/components/ui/primitives";
import { ManagedPostPreview } from "../managed-post-preview";
import { TelegramDraftEditor } from "../telegram-draft-editor";
import type { TelegramManagedPostEditor } from "../telegram-managed-post-editor";
import { TelegramPostSidebar } from "../telegram-post-sidebar";
import styles from "./posts-editor-v2.module.css";

/** v2 Posts: the list, then the editor with its preview beside it. Spec: SPEC.md, section 6. */
export function TelegramPostsEditorV2({ model }: Parameters<typeof TelegramManagedPostEditor>[0]) {
  return (
    <div className={styles.layout}>
      {/* Covers the panels, which stay mounted as in the classic editor. */}
      {model.isDeepLinkedPostLoading ? (
        <div className={styles.loading}>
          <LoadingState text={model.t("telegram.posts.editor.loadingPost")} />
        </div>
      ) : null}
      <div className={styles.list}>
        <TelegramPostSidebar model={model} />
      </div>
      <div className={styles.editor}>
        <TelegramDraftEditor model={model} />
      </div>
      <div className={styles.preview}>
        <ManagedPostPreview model={model} />
      </div>
    </div>
  );
}
