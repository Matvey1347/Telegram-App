"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import Link from "@/components/navigation/link";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { canMove, moveOne, targetTime } from "@/components/features/telegram/publication-plan-calendar/v2/calendar-move";
import type { Event } from "@/components/features/telegram/publication-plan-calendar/v2/calendar-data";
import { DateInput } from "@/components/ui/date-inputs";
import { canonicalizeTimeInputValue, TimeInput } from "@/components/ui/time-input";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { useAuth } from "@/hooks/use-auth";
import { telegramChannelsApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPostKeys } from "@/lib/query-keys";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import type { DayItem } from "./day-calendar-model";
import styles from "./post-window.module.css";

/** One post of the board, over the board itself: what it is, a new time, or away with it. */
export function PostWindow({ item, channel, timezone, now, ru, close }: {
  item: DayItem; channel?: { title: string; photoUrl?: string | null };
  timezone: string; now: Date; ru: boolean; close: () => void;
}) {
  const t = (russian: string, english: string) => (ru ? russian : english);
  const { workspace } = useAuth();
  const client = useQueryClient();
  const postId = item.managedPostId!;
  const { channelId } = item;
  const planned = (!item.ad && item.scheduledAt) || item.at;
  const [day, setDay] = useState(() => channelLocalDateKey(planned, timezone));
  const [time, setTime] = useState(() => channelLocalTime(planned, timezone));
  const [sure, setSure] = useState(false);
  const post = useQuery({
    queryKey: telegramPostKeys.managedDetail(channelId, postId),
    queryFn: () => telegramChannelsApi.managedPost(channelId, postId),
  });
  const status = item.ad ? null : item.status;
  // A VP moves in all its channels at once, so it is changed in the VP itself.
  const own = item.kind === "CONTENT";
  const movable = own && canMove({ kind: "CONTENT", status, scheduledAt: planned } as Event, workspace?.access, now.getTime());
  const removable = own && status === "SCHEDULED" && workspaceCan(workspace?.access, "posts.deleteAny");
  const clock = canonicalizeTimeInputValue(time);
  const target = clock ? targetTime(day, clock, timezone) : null;
  const same = day === channelLocalDateKey(planned, timezone) && clock === channelLocalTime(planned, timezone);
  const settle = async () => {
    await Promise.all([
      invalidateTelegramAdSalesDerivedQueries(client, { channelIds: [channelId], managedPosts: true, publicationCalendar: true }),
      client.invalidateQueries({ queryKey: telegramPostKeys.managedDetail(channelId, postId) }),
    ]);
  };
  const move = useMutation({
    retry: false,
    mutationFn: async (pressedAt: number) => {
      // The window can stay open past the chosen time.
      if (!target || Date.parse(target) <= pressedAt) throw new Error(t("Это время уже прошло", "This time has already passed"));
      await moveOne({ id: postId, channelId, kind: "CONTENT", status: "SCHEDULED" } as Event, target);
    },
    onSuccess: close,
    onSettled: settle,
  });
  const remove = useMutation({
    retry: false,
    // The board may be old: the server keeps the row of a post that has gone out meanwhile.
    mutationFn: () => telegramChannelsApi.deleteManagedPost(channelId, postId, { onlyUnpublished: true }),
    onSuccess: close,
    onSettled: settle,
  });
  const busy = move.isPending || remove.isPending;
  const failure = move.error ?? remove.error;

  return <Modal open onClose={close} closeLabel={t("Закрыть", "Close")} loading={busy}
    title={`${item.kind === "VP" ? t("ВП", "VP") : t("Пост", "Post")}, ${channelLocalTime(item.at, timezone)}`}>
    <div className={styles.window}>
      {post.data ? <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl}
        text={post.data.text ?? ""} imageUrls={post.data.imageUrls ?? []} mediaItems={post.data.mediaItems} buttonRows={post.data.buttonRows ?? undefined} />
        : <p role={post.isError ? "alert" : "status"}>{post.isError ? apiErrorMessage(post.error) : t("Открываю пост…", "Opening the post…")}</p>}
      {movable && <fieldset className={styles.when} disabled={busy}>
        <label>{t("День", "Day")}<DateInput value={day} min={channelLocalDateKey(now, timezone)} onChange={(event) => setDay(event.target.value)} /></label>
        <label>{t("Время", "Time")}<TimeInput value={time} onChange={(event) => setTime(event.target.value)} /></label>
        <Button loading={move.isPending} disabled={!target || same || Date.parse(target) <= now.getTime()} onClick={() => move.mutate(Date.now())}>
          {t("Изменить время", "Change time")}
        </Button>
      </fieldset>}
      {removable && (sure
        ? <div className={styles.sure}>
          <p>{t("Удалить пост совсем? Вернуть его будет нельзя.", "Delete the post for good? It cannot be brought back.")}</p>
          <Button loading={remove.isPending} onClick={() => remove.mutate()}>{t("Да, удалить", "Yes, delete")}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setSure(false)}>{t("Не удалять", "Keep it")}</Button>
        </div>
        : <Button variant="secondary" disabled={busy} onClick={() => setSure(true)}>{t("Удалить пост", "Delete post")}</Button>)}
      {/* The schedule stream refuses with a plain Error that already carries the reason. */}
      {failure && <p role="alert" className={styles.failure}>{isAxiosError(failure) ? apiErrorMessage(failure) : failure.message}</p>}
      {!own && <Link href={buildTelegramPostsUrl({ channelId, postId, postView: "editor" })} prefetch={false}>{t("Открыть пост", "Open the post")}</Link>}
    </div>
  </Modal>;
}
