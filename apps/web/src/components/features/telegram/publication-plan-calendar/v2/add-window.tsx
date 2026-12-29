"use client";

import Link from "@/components/navigation/link";
import { ChevronRight } from "lucide-react";
import { createActionsFor, createHrefForSlot } from "@/components/layout/v2/create-actions";
import { Modal } from "@/components/ui/v2/primitives";
import { offset, type Channel, type Slot } from "./calendar-data";
import { Avatar } from "./calendar-avatar";
import { dateLabel, heading } from "./calendar-views";
import s from "./calendar-windows.module.css";
import { channelName } from "@/lib/channel-name";

const TEXT: Record<string, { ru: [string, string]; en: [string, string] }> = {
  sale: { ru:["Продал рекламу","платят мне"], en:["Sell an ad","they pay me"] },
  "mutual-promotion": { ru:["Запланировать ВП","обмен"], en:["Plan a VP","an exchange"] },
  "own-channels": { ru:["Реклама своих каналов","без партнёра"], en:["Promote my own channels","no partner"] },
  post: { ru:["Пост","свой, без рекламы"], en:["Post","my own, not an ad"] },
};

type Access = Parameters<typeof createActionsFor>[0];

/** What the reader may put into the calendar. */
export const publicationActionsFor = (access: Access) => createActionsFor(access).filter(a => a.kind in TEXT);

/** "+" of a day or of one free slot: what to put there. */
export function AddWindow({ day, slot, channel, today, ru, access, close }: {
  day: string; slot?: Slot; channel?: Channel; today: string; ru: boolean;
  access?: Access; close: () => void;
}) {
  const actions = publicationActionsFor(access);
  const word = day===today ? (ru?"сегодня":"today") : day===offset(today,1) ? (ru?"завтра":"tomorrow") : dateLabel(day,ru);
  return <Modal open onClose={close} closeLabel={ru?"Закрыть":"Close"} title={slot ? heading(day,today,ru)+", "+slot.time : (ru?"Добавить на ":"Add on ")+word}>
    {channel && <div className={s.head}><Avatar channel={channel}/><b>{channelName(channel.title)}</b></div>}
    {actions.map(action => {
      const [title,caption] = TEXT[action.kind][ru?"ru":"en"];
      return <Link key={action.kind} className={s.row} href={createHrefForSlot(action,slot ? {channelId:slot.channelId,at:slot.scheduledAt} : {channelId:null,day})}>
        <span className={s.icon} data-tone={action.tone}><action.Icon size={20} strokeWidth={1.8} aria-hidden/></span>
        <span className={s.text}><b>{title}</b><small>{caption}</small></span>
        <ChevronRight size={16} aria-hidden className={s.arrow}/>
      </Link>;
    })}
    {!actions.length && <p>{ru?"Нет прав на создание":"No permission to create publications"}</p>}
  </Modal>;
}
