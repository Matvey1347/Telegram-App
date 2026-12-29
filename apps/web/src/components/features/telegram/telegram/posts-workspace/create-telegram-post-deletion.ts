"use client";

import { useModalAction } from "@/hooks/use-modal-action";
import { type TelegramManagedPost, telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { invalidateManagedPostScheduleReads } from "../managed-post-cache";
import type { useTelegramWorkspaceView } from "./use-telegram-workspace-view";
import type { TelegramPostWorkspaceProps } from "./telegram-post-workspace-model";
import type { useTelegramPostEditorState } from "./use-telegram-post-editor-state";
import type { useTelegramPostSelection } from "./use-telegram-post-selection";

type Input = Pick<
  ReturnType<typeof useTelegramWorkspaceView>,
  | "pushToast"
  | "t"
  | "locale"
  | "queryClient"
  | "localizedApiError"
> &
  Pick<
    TelegramPostWorkspaceProps,
    "channelId" | "channelPhotoUrl" | "onPostSelect"
  > &
  Pick<
    ReturnType<typeof useTelegramPostEditorState>,
    "editing" | "setSelectedPostIds"
  > &
  Pick<ReturnType<typeof useTelegramPostSelection>, "reset">;

export function createTelegramPostDeletion(input: Input) {
  const {
    pushToast,
    t,
    queryClient,
    localizedApiError,
    channelId,
    channelPhotoUrl,
    onPostSelect,
    editing,
    setSelectedPostIds,
    reset,
  } = input;

  const modalAction = useModalAction();

  /**
   * One-click delete (R268): the modal closes at once. Success and failure
   * are announced here exactly once, with no progress toast. Resolves with the
   * action result (a `status` outcome makes ConfirmDeleteModal skip its own
   * generic "deleted" alert) and rejects on failure.
   */
  const deletePosts = async (targetPosts: TelegramManagedPost[]) => {
    if (targetPosts.some((post) => post.readOnlyTelegramPost)) {
      pushToast(t("telegram.posts.editor.readOnlyDelete"), "info");
      return false;
    }
    return await modalAction.run(
      async () => {
        const result = await telegramChannelsApi.deleteManagedPosts(
          channelId,
          targetPosts.map((post) => post.id),
        );
        if (result.successCount === 0 && result.failedCount > 0) {
          // Nothing was deleted: surface it as one error alert.
          throw new Error(
            result.results.find((item) => !item.success && item.message)
              ?.message || t("telegram.posts.editor.deleteError"),
          );
        }
        const deletedPostIds = new Set(
          result.results
            .filter((item) => item.success)
            .map((item) => item.postId),
        );
        if (editing?.id && deletedPostIds.has(editing.id)) {
          reset();
          onPostSelect(null);
        }
        setSelectedPostIds((current) =>
          current.filter((id) => !deletedPostIds.has(id)),
        );
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: telegramPostKeys.managedLists(channelId),
          }),
          queryClient.invalidateQueries({
            queryKey: ["post-groups", channelId],
          }),
          invalidateManagedPostScheduleReads(queryClient, channelId),
        ]);
        return result;
      },
      {
        rethrow: true,
        successMessage: (result) =>
          result.failedCount
            ? t("telegram.posts.editor.deleteResultShort", {
                successful: result.successCount,
                failed: result.failedCount,
              })
            : targetPosts.length === 1
              ? t("telegram.posts.editor.deleted", {
                  title: targetPosts[0].title,
                })
              : t("telegram.posts.editor.deletedCount", {
                  count: result.successCount,
                }),
        errorMessage: (error) =>
          localizedApiError(error, t("telegram.posts.editor.deleteError")),
      },
    );
  };

  return { deletePosts };
}
