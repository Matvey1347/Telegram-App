"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { TimeInput } from "@/components/ui/time-input";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { invalidateTelegramAdSaleReads, invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramPostKeys, telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { calendarDateKey, calendarDisplayTime } from "../publication-calendar-index";
import { calendarDays, combineCalendar, offset, requestRanges, type Event } from "./calendar-data";
import { canMove, moveOne, targetTime } from "./calendar-move";
import { dateLabel, type ViewProps } from "./calendar-views";
import s from "./calendar-views.module.css";

type Props = {
  p: ViewProps; event: Event; initial: string; zone: string;
  close: () => void; done: (day: string, message: string) => void;
};

export function MoveDialog({ p, event, initial, zone, close, done }: Props) {
  const { workspace } = useAuth();
  const client = useQueryClient();
  const { ru } = p;
  const { channelId, adSaleId, scheduledAt, kind } = event;
  const [day,setDay] = useState(initial);
  const [time,setTime] = useState(event.time);
  const [cursor,setCursor] = useState(initial);
  const week = calendarDays("week",cursor);
  const days = week.concat(week.map(d => offset(d,7)));
  const [range] = requestRanges(days,zone);
  const dashboard = workspaceCan(workspace?.access,"dashboard.view");
  const occupancy = useQuery({
    queryKey: keys.dashboard(workspace?.id ?? "",[channelId],range),
    queryFn: () => api.dashboardCalendar([channelId],range),
    enabled: dashboard, staleTime: 60_000,
  });
  const plan = useQuery({
    queryKey: keys.occurrences(channelId,range),
    queryFn: () => api.occurrences(channelId,range),
    enabled: !dashboard || kind === "CONTENT", staleTime: 60_000,
  });
  const batch = occupancy.data;
  const current = combineCalendar([],batch ? [batch] : [],zone);
  const near = (current.get(day) ?? p.data.get(day))?.events.filter(e => e.channelId===channelId &&
    e.id!==event.id && !(kind==="VP" && e.kind==="VP" && e.scheduledAt===scheduledAt)) ?? [];
  const slots = kind==="CONTENT" || !dashboard ?
    plan.data?.filter(slot => slot.kind===(kind==="CONTENT"?"CONTENT":"AD") && slot.state==="AVAILABLE" && calendarDateKey(slot.scheduledAt,zone)===day) :
    current.get(day)?.slots.filter(slot=>!slot.top);
  const target = targetTime(day,time,zone);
  const same = day===calendarDateKey(scheduledAt,zone) && time===event.time;
  const busy = near.some(e=>e.time===time) || batch?.placements.some(a => a.id!==event.id && target &&
    a.topMinutes && Date.parse(target)>=Date.parse(a.scheduledAt) && Date.parse(target)<Date.parse(a.scheduledAt)+60000*a.topMinutes);
  const move = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!target || same || Date.parse(target)<=Date.now() || !canMove(event,workspace?.access,Date.now()))
        throw new Error(ru?"Выбери другое время":"Choose a different time");
      return moveOne(event,target);
    },
    onSettled: async (channels,error) => {
      // A VP refusal may be partial. Refresh the authoritative read even on a 409.
      const ids = channels?.length ? channels.map(c=>c.telegramChannelId) : [channelId];
      await Promise.all([
        invalidateTelegramAdSalesDerivedQueries(client,{
          channelIds: ids, managedPosts:true, publicationCalendar:true, availability:kind!=="CONTENT",
        }),
        adSaleId && invalidateTelegramAdSaleReads(client,{ saleId:adSaleId, lists:true }),
        kind==="VP" && client.invalidateQueries({ queryKey:crossPromotionPlanKeys.all }),
        kind==="CONTENT" && client.invalidateQueries({ queryKey:telegramPostKeys.managedDetail(channelId,event.id) }),
        ...(channels ?? []).map(c=>client.invalidateQueries({queryKey:telegramPostKeys.managedDetail(c.telegramChannelId,c.managedPostId)})),
      ]);
      if (!error) done(day,channels?.some(c=>c.state==="PENDING") ?
        (ru?"Ждём подтверждения Telegram":"Awaiting Telegram confirmation") :
        (ru?"Перенесено на ":"Moved to ")+dateLabel(day,ru)+", "+time);
    },
  });
  const changeWeek = (delta:number) => {
    const next = offset(days[0],delta);
    setCursor(next); setDay(next < p.today ? p.today : next);
  };
  return <Modal open onClose={close} title={ru?"Перенести":"Reschedule"} loading={move.isPending}>
    <div className="grid gap-3">
      <b>{event.title}</b>
      <p>{p.channels.find(c=>c.id===channelId)?.title} · {dateLabel(calendarDateKey(scheduledAt,zone),ru)}, {event.time}</p>
      {kind==="VP" && <p>{ru?"Перенесутся все каналы этого выхода ВП в указанное время.":"All channels of this VP publication at the original time will move."}</p>}
      <div className="flex items-center justify-between">
        <button className="p-3" disabled={days[0]<=p.today} aria-label={ru?"Раньше":"Earlier"} onClick={()=>changeWeek(-14)}><ChevronLeft/></button>
        <b>{dateLabel(days[0],ru)} – {dateLabel(days[13],ru)}</b>
        <button className="p-3" aria-label={ru?"Позже":"Later"} onClick={()=>changeWeek(14)}><ChevronRight/></button>
      </div>
      <div className={s.grid} data-strip="true">{days.map((d,i)=>
        <button key={d} disabled={d<p.today} className="disabled:opacity-40" aria-pressed={d===day}
          aria-current={d===day?"date":undefined} aria-label={dateLabel(d,ru)} onClick={()=>setDay(d)}>
          {i<7 && <small>{dateLabel(d,ru,{weekday:"short"})}</small>}<b>{+d.slice(-2)}</b>
          <span className={s.dots}>{current.get(d)?.events.slice(0,3).map(e=><i key={e.id} data-kind={e.kind}/>)}</span>
        </button>)}</div>
      {!!near.length && <p className="text-sm">{ru?"Уже стоит: ":"Scheduled: "}{near.slice(0,5).map(e=>e.time+" "+e.title).join(", ")}</p>}
      <div className="nx-chips">{slots?.map(slot=>{
        const t = calendarDisplayTime(slot.scheduledAt,zone);
        return <button key={slot.scheduledAt} aria-pressed={t===time} onClick={()=>setTime(t)}>{t}</button>;
      })}</div>
      {(occupancy.isError || plan.isError) && <p role="alert">{ru?"Не удалось проверить свободное время":"Could not check availability"}</p>}
      <label>{ru?"Своё время":"Custom time"} · {zone}<TimeInput value={time} onChange={e=>setTime(e.target.value)}/></label>
      {busy && <p role="alert" className="text-amber-300">{ru?"Пересечение с другим выходом":"Overlaps another publication"}</p>}
      {move.isError && <p role="alert" className="text-rose-300">{apiErrorMessage(move.error)}</p>}
      <Button loading={move.isPending} disabled={!target || same || Date.parse(target)<=Date.now()}
        onClick={()=>move.mutate()}>{same ? (ru?"Выбери другой день или время":"Choose another day or time") :
          (ru?"Перенести на ":"Move to ")+dateLabel(day,ru)+", "+time}</Button>
    </div>
  </Modal>;
}
