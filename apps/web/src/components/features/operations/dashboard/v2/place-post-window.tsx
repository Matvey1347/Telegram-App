"use client";

import { useRef, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import Link from "@/components/navigation/link";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button, Modal } from "@/components/ui/v2/primitives";
import type { ExactSlot } from "@/hooks/use-create-request";
import { telegramChannelsApi } from "@/lib/api";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPostKeys } from "@/lib/query-keys";
import { dayLabel, type DayItem } from "./day-calendar-model";
import styles from "./post-window.module.css";

type Channel = { id: string; title: string; photoUrl?: string | null };

/** "+ → Post" of a free slot: a ready draft is offered and shown, and one press puts it there. */
export function PlacePostWindow({ slot, channels, items, slots, days, timezone, ru, close }: {
  slot: ExactSlot; channels: Channel[]; items: DayItem[]; slots?: TelegramPublicationSlotOccurrencesByChannel; days: string[]; timezone: string; ru: boolean; close: () => void;
}) {
  const t = (russian: string, english: string) => (ru ? russian : english);
  const client = useQueryClient();
  const [picked, setPicked] = useState([slot.channelId]);
  const [turn, setTurn] = useState<Record<string, number>>({});
  const [done, setDone] = useState<string[]>([]);
  const [failures, setFailures] = useState<Record<string, string>>({});
  /** Drafts whose send has no answer yet, by channel: looked up before anything else goes there. */
  const tried = useRef<Record<string, string>>({});
  const instant = Date.parse(slot.at);
  const slotOf = (channelId: string) => slots?.[channelId]?.find((row) => Date.parse(row.scheduledAt) === instant);
  const taken = (channelId: string) => {
    const row = slotOf(channelId);
    return (!!row && row.state !== "AVAILABLE") || items.some((item) => item.channelId === channelId && Date.parse(item.at) === instant);
  };
  const reads = useQueries({
    queries: picked.map((channelId) => ({
      queryKey: [...telegramPostKeys.managedLists(channelId), "slot-drafts", slot.at],
      queryFn: () => telegramChannelsApi.slotDrafts(channelId, slot.at),
    })),
  });
  const rows = picked.map((channelId, index) => {
    const found = reads[index].data?.drafts ?? [];
    return {
      channel: channels.find(({ id }) => id === channelId)!, read: reads[index], found,
      draft: done.includes(channelId) ? undefined : found[(turn[channelId] ?? 0) % found.length],
    };
  });
  const ready = rows.filter((row) => row.draft && !taken(row.channel.id));
  const stands = async (channelId: string, postId: string) => {
    const post = await telegramChannelsApi.managedPost(channelId, postId);
    return ["SCHEDULED", "PUBLISHING", "PUBLISHED"].includes(post.status) && Date.parse(post.scheduledAt ?? "") === instant;
  };
  const place = useMutation({
    retry: false,
    mutationFn: async (pressedAt: number) => {
      // The window can stay open past the time of the slot.
      if (Date.parse(slot.at) <= pressedAt) throw new Error(t("Это время уже прошло", "This time has already passed"));
      const refused: Record<string, string> = {};
      // One channel after another: a refusal in one leaves the others to be placed.
      for (const { channel, draft } of ready) {
        const placed = () => { delete tried.current[channel.id]; setDone((ids) => [...ids, channel.id]); };
        try {
          // The answer of the last press may be lost: that draft could already stand here.
          if (tried.current[channel.id] && await stands(channel.id, tried.current[channel.id])) { placed(); continue; }
          tried.current[channel.id] = draft!.id;
          await telegramChannelsApi.scheduleManagedPost(channel.id, draft!.id, slot.at, undefined, false,
            slotOf(channel.id)?.slotId, undefined, draft!.updatedAt);
          placed();
        } catch (error) {
          const sent = tried.current[channel.id];
          if (sent && await stands(channel.id, sent).catch(() => false)) { placed(); continue; }
          refused[channel.id] = isAxiosError(error) ? apiErrorMessage(error) : (error as Error).message;
        }
      }
      setFailures(refused);
      await invalidateTelegramAdSalesDerivedQueries(client, {
        channelIds: ready.map(({ channel }) => channel.id), managedPosts: true, publicationCalendar: true,
      });
      return Object.keys(refused).length;
    },
    onSuccess: (refused) => { if (!refused) close(); },
  });
  const busy = place.isPending;
  const others = channels.filter(({ id }) => !picked.includes(id));

  return <Modal open onClose={close} closeLabel={t("Закрыть", "Close")} loading={busy}
    title={`${t("Пост", "Post")}: ${dayLabel(slot.at, days, timezone, ru)}, ${channelLocalTime(slot.at, timezone)}`}>
    <div className={styles.window}>
      {rows.map(({ channel, read, found, draft }) => <section key={channel.id} className={styles.channel} aria-label={channel.title}>
        <header>
          <b>{channel.title}</b>
          {channel.id !== slot.channelId && !done.includes(channel.id) && <button type="button" disabled={busy}
            onClick={() => setPicked((ids) => ids.filter((id) => id !== channel.id))}>{t("Убрать", "Remove")}</button>}
        </header>
        {done.includes(channel.id) ? <p role="status">{t("Поставлен", "Placed")}</p>
          : taken(channel.id) ? <p className={styles.failure}>{t("В это время здесь уже занято.", "This time is already taken here.")}</p>
          : read.isError ? <><p role="alert">{apiErrorMessage(read.error)}</p>
            <Link href={buildTelegramPostsUrl({ channelId: channel.id, postView: "editor" })} prefetch={false}>{t("Открыть посты канала", "Open the channel's posts")}</Link></>
            : !read.data ? <p role="status">{t("Ищу черновик…", "Looking for a draft…")}</p>
              : !draft ? <p>{read.data.sameTypeSkipped
                ? t("Нет подходящего черновика: готовые того же типа, что соседние посты.", "No suitable draft: the ready ones are of the same type as the posts next to it.")
                : t("Нет готового черновика.", "No ready draft.")}</p>
                : <>
                  <TelegramPostPreview compact channelTitle={channel.title} channelPhotoUrl={channel.photoUrl} text={draft.text ?? ""}
                    imageUrls={draft.imageUrls} mediaItems={draft.mediaItems} buttonRows={draft.buttonRows ?? undefined} />
                  {found.length > 1 && <Button variant="secondary" disabled={busy}
                    onClick={() => setTurn((all) => ({ ...all, [channel.id]: (all[channel.id] ?? 0) + 1 }))}>{t("Другой вариант", "Another one")}</Button>}
                </>}
        {failures[channel.id] && !done.includes(channel.id) && <p role="alert" className={styles.failure}>{failures[channel.id]}</p>}
      </section>)}
      {others.length > 0 && <div className={styles.more}>
        <span>{t("Ещё в это же время:", "Also at this time:")}</span>
        {others.map(({ id, title }) => <button key={id} type="button" disabled={busy} onClick={() => setPicked((ids) => [...ids, id])}>+ {title}</button>)}
      </div>}
      {place.isError && <p role="alert" className={styles.failure}>{place.error.message}</p>}
      <Button loading={busy} disabled={!ready.length || rows.some((row) => !taken(row.channel.id) && row.read.isLoading)} onClick={() => place.mutate(Date.now())}>
        {ready.length > 1 ? t(`Поставить (${ready.length})`, `Place (${ready.length})`) : t("Поставить", "Place")}
      </Button>
    </div>
  </Modal>;
}
