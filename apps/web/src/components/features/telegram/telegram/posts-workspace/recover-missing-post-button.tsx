"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { invalidateManagedPostScheduleReads } from "../managed-post-cache";

export function RecoverMissingPostButton({
  channelId,
  postId,
  disabled,
}: {
  channelId: string;
  postId: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const recovery = useMutation({
    mutationFn: () =>
      telegramChannelsApi.recoverMissingPostToBot(channelId, postId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramPostKeys.managedLists(channelId),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramPostKeys.managedDetail(channelId, postId),
        }),
        invalidateManagedPostScheduleReads(queryClient, channelId),
      ]);
    },
  });
  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled || recovery.isPending || recovery.isSuccess}
        onClick={() => recovery.mutate()}
      >
        {t("telegram.posts.editor.recoverMissing")}
      </Button>
      {recovery.isSuccess ? (
        <p role="status">{t("telegram.posts.editor.recoverMissingDone")}</p>
      ) : null}
      {recovery.isError ? (
        <p role="alert">{t("telegram.posts.editor.recoverMissingError")}</p>
      ) : null}
    </div>
  );
}
