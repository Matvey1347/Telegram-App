"use client";

import { useLayoutEffect, useRef } from "react";
import { useModalAction } from "@/hooks/use-modal-action";
import { type TelegramManagedPost, telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { invalidateManagedPostScheduleReads } from "../managed-post-cache";
import { usePostsDeleteJob } from "../use-posts-delete-job";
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
    "editing" | "selectedPostIds" | "setSelectedPostIds"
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
    setSelectedPostIds,
  } = input;

  const modalAction = useModalAction();
  const deleteByJob = usePostsDeleteJob(channelId);
  // A job ends minutes later: another post may be open and others selected.
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  const forget = (deleted: Set<string>) => {
    const { editing, selectedPostIds, reset, onPostSelect } = latest.current;
    if (editing?.id && deleted.has(editing.id)) {
      reset();
      onPostSelect(null);
    }
    // After `reset`, which clears the selection too.
    setSelectedPostIds(selectedPostIds.filter((id) => !deleted.has(id)));
  };

  /** Several posts take minutes: the server goes on without the page. */
  const deleteSeveral = async (postIds: string[]) => {
    try {
      await deleteByJob({ postIds }, forget);
    } catch (error) {
      pushToast(
        localizedApiError(error, t("telegram.posts.editor.deleteError")),
        "error",
      );
    }
    // The shared job layer tells the outcome.
    return false;
  };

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
    if (targetPosts.length > 1)
      return await deleteSeveral(targetPosts.map((post) => post.id));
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
        forget(deletedPostIds);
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
            : t("telegram.posts.editor.deleted", {
                title: targetPosts[0].title,
              }),
        errorMessage: (error) =>
          localizedApiError(error, t("telegram.posts.editor.deleteError")),
      },
    );
  };

  return { deletePosts };
}
