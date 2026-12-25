"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button } from "@/components/ui/v2/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPostKeys } from "@/lib/query-keys";
import styles from "./post-window.module.css";

const reason = (error: Error) => (isAxiosError(error) ? apiErrorMessage(error) : error.message);

/** Another ready post of the channel takes the time of this one, which returns to drafts. */
export function ReplacePost({ postId, channelId, at, channel, ru, onBusy, onSettled, onDone }: {
  postId: string; channelId: string; at: string; channel?: { title: string; photoUrl?: string | null };
  ru: boolean; onBusy: (busy: boolean) => void; onSettled: () => Promise<void>; onDone: () => void;
}) {
  const t = (russian: string, english: string) => (ru ? russian : english);
  const [turn, setTurn] = useState(0);
  const read = useQuery({
    queryKey: [...telegramPostKeys.managedLists(channelId), "slot-drafts", at, postId],
    queryFn: () => telegramChannelsApi.slotDrafts(channelId, at, postId),
  });
  const drafts = read.data?.drafts ?? [];
  const draft = drafts[turn % drafts.length];
  const replace = useMutation({
    retry: false,
    onMutate: () => onBusy(true),
    mutationFn: async () => {
      try {
        await telegramChannelsApi.replaceScheduledPost(channelId, postId, { draftId: draft.id, draftUpdatedAt: draft.updatedAt, scheduledAt: at });
      } catch (error) {
        // The answer may be lost on the way: the new post could already stand here.
        const post = await telegramChannelsApi.managedPost(channelId, draft.id).catch(() => null);
        if (!post || !["SCHEDULED", "PUBLISHING", "PUBLISHED"].includes(post.status) || Date.parse(post.scheduledAt ?? "") !== Date.parse(at)) throw error;
      }
    },
    onSuccess: onDone,
    onSettled: async () => { onBusy(false); await onSettled(); },
  });
  if (read.isError) return <p role="alert" className={styles.failure}>{apiErrorMessage(read.error)}</p>;
  if (!read.data) return <p role="status">{t("Ищу готовые посты…", "Looking for ready posts…")}</p>;
  if (!draft) return <p>{read.data.sameTypeSkipped
    ? t("Нет подходящего поста: готовые того же типа, что соседние.", "No suitable post: the ready ones are of the same type as those next to it.")
    : t("Нет готовых постов.", "No ready posts.")}</p>;
  return <div className={styles.channel}>
    <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} text={draft.text ?? ""}
      imageUrls={draft.imageUrls} mediaItems={draft.mediaItems} buttonRows={draft.buttonRows ?? undefined} />
    {drafts.length > 1 && <Button variant="secondary" disabled={replace.isPending} onClick={() => { replace.reset(); setTurn(turn + 1); }}>
      {t("Другой вариант", "Another one")}
    </Button>}
    <p>{t("Этот пост встанет на то же время, а прежний вернётся в черновики.", "This post takes the same time, and the old one returns to drafts.")}</p>
    {replace.error && <p role="alert" className={styles.failure}>{reason(replace.error)}</p>}
    <Button loading={replace.isPending} onClick={() => replace.mutate()}>{t("Заменить", "Replace")}</Button>
  </div>;
}
