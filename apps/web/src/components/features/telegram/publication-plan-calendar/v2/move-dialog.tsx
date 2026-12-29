"use client";

import { FormField } from "@/components/ui/primitives";
import { useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { TimeInput } from "@/components/ui/time-input";
import { useAuth } from "@/hooks/use-auth";
import { isAxiosError } from "axios";
import type { CrossPromotionMoveConflictDetails } from "@telegram-system/shared";
import { telegramAdSalesApi, telegramPublicationSchedulesApi as api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { telegramAdSalesKeys, invalidateTelegramAdSaleReads, invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramPostKeys, telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useAdTopWarning } from "../../telegram/ad-top-notice";
import { calendarDateKey, calendarDisplayTime } from "../publication-calendar-index";
import { calendarDays, combineCalendar, offset, requestRanges, type Event } from "./calendar-data";
import { canMove, moveOne, targetTime } from "./calendar-move";
import { dateLabel, Mosaic, type ViewProps } from "./calendar-views";
import { zoneLabel } from "@/lib/zone-label";
import s from "./calendar-views.module.css";
import { channelName } from "@/lib/channel-name";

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
  const siblings = event.deliveries?.filter(d=>d.scheduledAt===scheduledAt) ?? [];
  const ids = [...new Set([channelId,...siblings.map(d=>d.channelId)])].sort();
  const titleOf = (id:string) => (p.allChannels??p.channels).find(c=>c.id===id)?.title;
  const name = (id:string) => channelName(titleOf(id)) || id;
  const occupancy = useQueries({
    queries:Array.from({length:Math.ceil(ids.length/20)},(_,i)=>ids.slice(20*i,20*i+20)).map(group=>({
      queryKey:dashboard ? keys.dashboard(workspace?.id??"",group,range) : keys.occurrencesByChannels(group,range),
      queryFn:async ()=>dashboard ? api.dashboardCalendar(group,range) : {
        adSlotsByChannel:await api.occurrencesByChannels(group,range),publications:[],placements:[],carriedTops:[],
      },
      staleTime:60_000,
    })),
  });
  const plan = useQuery({
    queryKey: keys.occurrences(channelId,range),
    queryFn: () => api.occurrences(channelId,range),
    enabled: kind==="CONTENT", staleTime: 60_000,
  });
  // An ad outside a publication plan has only a dashboard entry. Resolve its
  // version from the deal, refusing to overwrite an already moved placement.
  const sale = useQuery({
    queryKey: telegramAdSalesKeys.detail(adSaleId??"none"),
    queryFn:()=>telegramAdSalesApi.getSale(adSaleId!),
    enabled:!!adSaleId && !event.placementUpdatedAt && workspaceCan(workspace?.access,"adSales.sales.view"),
    retry:false,
  });
  const placement = sale.data?.placements.find(a=>a.id===event.id && a.scheduledAt===scheduledAt &&
    a.telegramChannelId===channelId && ["DRAFT","RESERVED","SCHEDULED"].includes(a.status));
  const placementUpdatedAt = event.placementUpdatedAt ?? placement?.updatedAt;
  const stale = kind==="AD" && !placementUpdatedAt;
  const batches = occupancy.flatMap(q=>q.data?[q.data]:[]);
  const current = combineCalendar([],batches,zone);
  const near = (dashboard ? current : p.data).get(day)?.events.filter(e => ids.includes(e.channelId) &&
    e.id!==event.id && !siblings.some(d=>d.managedPostId===e.id) &&
    !(kind==="VP" && e.crossPromotionPlanId===event.crossPromotionPlanId &&
      e.publicationId===event.publicationId && e.scheduledAt===scheduledAt)) ?? [];
  const slots = kind==="CONTENT" ?
    plan.data?.filter(slot => slot.kind==="CONTENT" && slot.state==="AVAILABLE" && calendarDateKey(slot.scheduledAt,zone)===day) :
    current.get(day)?.slots.filter(slot=>slot.channelId===channelId && !slot.top &&
      ids.every(id=>current.get(day)?.slots.some(s=>s.channelId===id && !s.top && s.scheduledAt===slot.scheduledAt)));
  const times = [...new Set(slots?.map(slot=>calendarDisplayTime(slot.scheduledAt,zone)))];
  const [openedAt] = useState(()=>Date.now());
  const target = targetTime(day,time,zone);
  const same = day===calendarDateKey(scheduledAt,zone) && time===event.time;
  const busy = new Set(near.filter(e=>e.time===time).map(e=>e.channelId));
  // A post under a sold ad gets a precise warning instead of the general one; the move stays possible.
  const adWarning = useAdTopWarning(channelId,kind==="CONTENT" ? target : null,zone,ru);
  for (const batch of batches) {
    for (const a of adWarning ? [] : batch.placements) {
      const start = Date.parse(a.publishedAt??a.scheduledAt);
      if (target && a.id!==event.id && a.topMinutes && Date.parse(target)>=start &&
        Date.parse(target)<start+60000*a.topMinutes) busy.add(a.channelId);
    }
    for (const [id,slots] of Object.entries(batch.adSlotsByChannel)) {
      if (!same && slots.some(s=>s.state==="OCCUPIED" && s.scheduledAt===target)) busy.add(id);
    }
  }
  const outcomes = (error:unknown) => {
    if (kind!=="VP" || !isAxiosError<{details?:CrossPromotionMoveConflictDetails}>(error) ||
      error.response?.status!==409) return [];
    const rows = error.response.data?.details?.channels;
    return Array.isArray(rows) ? rows : [];
  };
  const move = useMutation({
    retry: false,
    mutationFn: async (now:number) => {
      if (!target || same || Date.parse(target)<=now || !canMove(event,workspace?.access,now))
        throw new Error(ru?"Выбери другое время":"Choose a different time");
      return moveOne({...event,placementUpdatedAt},target);
    },
    onSettled: async (channels,error) => {
      // A VP refusal may be partial. Refresh the authoritative read even on a 409.
      const results = channels ?? outcomes(error);
      await Promise.all([
        invalidateTelegramAdSalesDerivedQueries(client,{
          channelIds: [...new Set([...ids,...results.map(c=>c.telegramChannelId)])],
          analytics:kind==="AD", recognition:kind==="AD", managedPosts:true, publicationCalendar:true, availability:kind!=="CONTENT",
        }),
        adSaleId && invalidateTelegramAdSaleReads(client,{ saleId:adSaleId, lists:true }),
        kind==="VP" && client.invalidateQueries({ queryKey:crossPromotionPlanKeys.all }),
        kind==="CONTENT" && client.invalidateQueries({ queryKey:telegramPostKeys.managedDetail(channelId,event.id) }),
        ...results.map(c=>client.invalidateQueries({queryKey:telegramPostKeys.managedDetail(c.telegramChannelId,c.managedPostId)})),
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
      <div className="flex items-center gap-3"><Mosaic channels={(p.allChannels??p.channels).filter(c=>ids.includes(c.id))}/>
        <div className="min-w-0 wrap-anywhere"><b>{event.title}</b>
          <p className="text-sm text-neutral-500">{ids.map(name).join(", ")} · {ru?"сейчас ":"now "}{dateLabel(calendarDateKey(scheduledAt,zone),ru)}, {event.time}</p></div></div>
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
      {!!near.length && <p className="text-sm">{ru?"Уже стоит: ":"Scheduled: "}{near.slice(0,5).map(e=>name(e.channelId)+" "+e.time+" "+e.title).join(", ")}</p>}
      <b>{ru?"Время, ":"Time, "}{zoneLabel(zone,ru)}</b>
      <div className="nx-chips">{times.map(t=>
        <button key={t} aria-pressed={t===time} onClick={()=>setTime(t)}>{t}</button>)}</div>
      {(occupancy.some(q=>q.isError) || plan.isError) && <p role="alert">{ru?"Не удалось проверить свободное время":"Could not check availability"}</p>}
      <FormField as="label" label={ru?"Своё время":"Custom time"}><TimeInput value={time} onChange={e=>setTime(e.target.value)}/></FormField>
      <p className="text-sm text-neutral-500">{times.length ? (ru?"Показано свободное время. Своё можно поставить любое.":"Free time is shown. You can set any time of your own.") :
        (ru?"Свободных мест в этот день нет. Поставь своё время или выбери другой день.":"No free places on this day. Set your own time or choose another day.")}</p>
      {adWarning && <p role="alert" className="text-amber-300">{adWarning}</p>}
      {busy.size>0 && <p role="alert" className="text-amber-300">{ru?"Пересечение с другим выходом":"Overlaps another publication"} · {[...busy].map(name).join(", ")}</p>}
      {stale && !sale.isLoading && <p role="alert">{ru?"Обнови данные сделки":"Refresh the deal before moving it"}</p>}
      {outcomes(move.error).map(c=><p key={c.managedPostId}>{name(c.telegramChannelId)} · {
        c.state==="REFUSED" ? (ru?"отказ":"refused") : c.state==="MOVED" ? (ru?"перенесено":"moved") : (ru?"ожидает":"pending")
      }</p>)}
      {move.isError && <p role="alert" className="text-rose-300">{apiErrorMessage(move.error)}</p>}
      <Button loading={move.isPending} disabled={stale || occupancy.some(q=>q.isLoading) || !target || same || Date.parse(target)<=openedAt}
        onClick={()=>move.mutate(Date.now())}>{same ? (ru?"Выбери другой день или время":"Choose another day or time") :
          (ru?"Перенести на ":"Move to ")+dateLabel(day,ru)+", "+time}</Button>
    </div>
  </Modal>;
}
