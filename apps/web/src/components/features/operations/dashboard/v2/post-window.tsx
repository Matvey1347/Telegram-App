"use client";

import { FormField } from "@/components/ui/primitives";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { CalendarClock, ChevronDown, Eye, Replace, Trash2, type LucideIcon } from "lucide-react";
import Link from "@/components/navigation/link";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import { canMove, moveOne, targetTime } from "@/components/features/telegram/publication-plan-calendar/v2/calendar-move";
import type { Event } from "@/components/features/telegram/publication-plan-calendar/v2/calendar-data";
import { DateInput } from "@/components/ui/date-inputs";
import { canonicalizeTimeInputValue, TimeInput } from "@/components/ui/time-input";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { useAuth } from "@/hooks/use-auth";
import { telegramChannelsApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPostKeys } from "@/lib/query-keys";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import type { DayItem } from "./day-calendar-model";
import { NameAvatar } from "./name-avatar";
import { ReplacePost } from "./replace-post";
import styles from "./post-window.module.css";

type Action = "preview" | "time" | "replace" | "delete";

/** One post of the board, over the board itself: what it is in short, and what can be done with it. */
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
  const [open, setOpen] = useState<Action | null>(null);
  const [replacing, setReplacing] = useState(false);
  const post = useQuery({
    queryKey: telegramPostKeys.managedDetail(channelId, postId),
    queryFn: () => telegramChannelsApi.managedPost(channelId, postId),
  });
  const status = item.ad ? null : item.status;
  // A VP moves in all its channels at once, so it is changed in the VP itself.
  const own = item.kind === "CONTENT";
  const movable = own && canMove({ kind: "CONTENT", status, scheduledAt: planned } as Event, workspace?.access, now.getTime());
  const removable = own && status === "SCHEDULED" && workspaceCan(workspace?.access, "posts.deleteAny");
  // The old post returns to drafts, so the right to edit is asked for too.
  const replaceable = movable && workspaceCan(workspace?.access, "posts.editAny");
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
    mutationFn: () => telegramChannelsApi.deleteUnpublishedManagedPost(channelId, postId),
    onSuccess: close,
    onSettled: settle,
  });
  const busy = move.isPending || remove.isPending || replacing;
  const failure = move.error ?? remove.error;

  const missed = post.data?.lastError === "NATIVE_SCHEDULE_MISSING";
  const trouble = post.data?.lastError?.startsWith("REPLACEMENT_UNCONFIRMED")
    ? t("Замена прервалась, выход этого поста не подтверждён. Проверьте канал и очередь в Telegram. Система проверяет сама и не отправит пост, пока это неясно.",
      "The replacement was interrupted, and this post is not confirmed to go out. Check the channel and the queue in Telegram. The system keeps checking and does not send the post until this is clear.")
    : missed
      ? t("Пост не вышел: в Telegram его не нашли. Проверьте канал и очередь; если поста там нет, поставьте его снова.",
        "The post did not go out: it was not found in Telegram. Check the channel and the queue; if it is not there, schedule it again.")
      : null;
  const photo = post.data?.imageUrls?.[0];
  const text = telegramPreviewPlainText(post.data?.text ?? "").replace(/\s+/g, " ").trim();
  const action = (key: Action, Icon: LucideIcon, label: string) => <button type="button" className={styles.action} aria-expanded={open === key}
    disabled={busy} onClick={() => { move.reset(); remove.reset(); setOpen(open === key ? null : key); }}>
    <Icon size={20} strokeWidth={1.8} aria-hidden /><span>{label}</span><ChevronDown size={16} aria-hidden />
  </button>;

  return <Modal open onClose={close} closeLabel={t("Закрыть", "Close")} loading={busy}
    title={`${item.kind === "VP" ? t("ВП", "VP") : t("Пост", "Post")}, ${channelLocalTime(item.at, timezone)}`}>
    <div className={styles.window}>
      <div className={styles.brief}>
        <NameAvatar name={channel?.title ?? ""} photoUrl={channel?.photoUrl} channel />
        <div>
          <b>{channelName(channel?.title)}</b>
          {post.data ? <p>{text || item.title || t("Пост без текста", "A post without text")}</p>
            : <p role={post.isError ? "alert" : "status"}>{post.isError ? apiErrorMessage(post.error) : t("Открываю пост…", "Opening the post…")}</p>}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photo && <img src={photo} alt="" loading="lazy" />}
      </div>
      {trouble && <p role="alert" className={styles.failure}>{trouble}</p>}
      {post.data && action("preview", Eye, t("Посмотреть превью", "See the preview"))}
      {open === "preview" && post.data && <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl}
        text={post.data.text ?? ""} imageUrls={post.data.imageUrls ?? []} mediaItems={post.data.mediaItems} buttonRows={post.data.buttonRows ?? undefined} />}
      {movable && action("time", CalendarClock, t("Изменить время", "Change time"))}
      {open === "time" && movable && <fieldset className={styles.when} disabled={busy}>
        <FormField as="label" label={t("День", "Day")}><DateInput value={day} min={channelLocalDateKey(now, timezone)} onChange={(event) => setDay(event.target.value)} /></FormField>
        <FormField as="label" label={t("Время", "Time")}><TimeInput value={time} onChange={(event) => setTime(event.target.value)} /></FormField>
        <Button loading={move.isPending} disabled={!target || same || Date.parse(target) <= now.getTime()} onClick={() => move.mutate(Date.now())}>
          {t("Перенести", "Move")}
        </Button>
      </fieldset>}
      {replaceable && action("replace", Replace, t("Заменить другим постом", "Replace with another post"))}
      {open === "replace" && replaceable && <ReplacePost postId={postId} channelId={channelId} at={planned} channel={channel} ru={ru}
        onBusy={setReplacing} onSettled={settle} onDone={close} />}
      {removable && action("delete", Trash2, t("Удалить пост", "Delete post"))}
      {open === "delete" && removable && <div className={styles.sure}>
        <p>{t("Удалить пост совсем? Вернуть его будет нельзя.", "Delete the post for good? It cannot be brought back.")}</p>
        <Button loading={remove.isPending} onClick={() => remove.mutate()}>{t("Да, удалить", "Yes, delete")}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setOpen(null)}>{t("Не удалять", "Keep it")}</Button>
      </div>}
      {/* The schedule stream refuses with a plain Error that already carries the reason. */}
      {failure && <p role="alert" className={styles.failure}>{isAxiosError(failure) ? apiErrorMessage(failure) : failure.message}</p>}
      {(!own || missed) && <Link href={buildTelegramPostsUrl({ channelId, postId, postView: "editor" })} prefetch={false}>{t("Открыть пост", "Open the post")}</Link>}
    </div>
  </Modal>;
}
