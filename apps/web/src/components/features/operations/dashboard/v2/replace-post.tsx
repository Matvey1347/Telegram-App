"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button } from "@/components/ui/v2/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { isAnsweredRefusal } from "@/lib/http/api-progress";
import { telegramPostKeys } from "@/lib/query-keys";
import styles from "./post-window.module.css";

/** Nobody knows yet whether the replacement happened, so it is not offered again. */
class UnconfirmedReplacement extends Error {}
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
        if (isAnsweredRefusal(error)) throw /about to go out/.test((error as Error).message)
          ? new Error(t("Менять уже поздно: пост вот-вот выйдет. Пост из очереди Telegram можно заменить не позже чем за 5 минут до выхода.",
            "It is too late to replace: the post is about to go out. A post in the Telegram queue can be replaced no later than 5 minutes before its time."))
          : error;
        // The answer was lost. Only both halves together are a finished replacement: someone else
        // could have put this draft here, and an interrupted one still has the old post scheduled.
        const [post, old] = await Promise.all([draft.id, postId].map((id) => telegramChannelsApi.managedPost(channelId, id).catch(() => null)));
        const stands = post && ["SCHEDULED", "PUBLISHING", "PUBLISHED"].includes(post.status) && Date.parse(post.scheduledAt ?? "") === Date.parse(at);
        if (!stands || old?.status !== "DRAFT")
          throw new UnconfirmedReplacement(t("Ответ сервера не пришёл, замена не подтверждена. Проверьте пост на доске.", "The server did not answer, so the replacement is not confirmed. Check the post on the board."));
      }
    },
    onSuccess: onDone,
    onSettled: async () => { onBusy(false); await onSettled(); },
  });
  // The list is read again after a failure and may lose its last post: the reason stays.
  const failure = replace.error && <p role="alert" className={styles.failure}>{reason(replace.error)}</p>;
  if (replace.error instanceof UnconfirmedReplacement) return failure;
  if (read.isError) return <>{failure}<p role="alert" className={styles.failure}>{apiErrorMessage(read.error)}</p></>;
  if (!read.data) return <>{failure}<p role="status">{t("Ищу готовые посты…", "Looking for ready posts…")}</p></>;
  const skipped = read.data.withButtonsSkipped;
  const buttons = !!skipped && <p>{t(`Посты с кнопками не показаны (${skipped}): их нельзя поставить на замену.`, `Posts with buttons are not shown (${skipped}): they cannot be a replacement.`)}</p>;
  if (!draft) return <div className={styles.channel}>{failure}{(!skipped || !!read.data.sameTypeSkipped) && <p>{read.data.sameTypeSkipped
    ? t("Нет подходящего поста: готовые того же типа, что соседние.", "No suitable post: the ready ones are of the same type as those next to it.")
    : t("Нет готовых постов.", "No ready posts.")}</p>}{buttons}</div>;
  return <div className={styles.channel}>
    <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} text={draft.text ?? ""}
      imageUrls={draft.imageUrls} mediaItems={draft.mediaItems} buttonRows={draft.buttonRows ?? undefined} />
    {drafts.length > 1 && <Button variant="secondary" disabled={replace.isPending} onClick={() => { replace.reset(); setTurn(turn + 1); }}>
      {t("Другой вариант", "Another one")}
    </Button>}
    {buttons}
    <p>{t("Этот пост встанет на то же время, а прежний вернётся в черновики.", "This post takes the same time, and the old one returns to drafts.")}</p>
    {failure}
    <Button loading={replace.isPending} onClick={() => replace.mutate()}>{t("Заменить", "Replace")}</Button>
  </div>;
}
