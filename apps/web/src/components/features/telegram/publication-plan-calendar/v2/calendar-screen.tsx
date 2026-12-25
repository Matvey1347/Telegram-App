"use client";

import { useState } from "react";
import Link from "@/components/navigation/link";
import { ChevronLeft, ChevronRight, Ellipsis, RefreshCw, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { createActionsFor } from "@/components/layout/v2/create-actions";
import { Button, Modal, PageHeader, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { DateInput, ErrorState, LoadingState } from "@/components/ui/primitives";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { telegramChannelNetworksApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { networkKeys } from "@/lib/query-keys";
import { PublicationSchedulesModal } from "../../telegram/publication-schedules-modal";
import { PublicationCalendarEventEditor } from "../publication-calendar-event-editor";
import { calendarDateKey } from "../publication-calendar-index";
import { calendarDays, shift, type Event, type Period, type Slot } from "./calendar-data";
import { Avatar, CalendarViews, ChannelDay, dateLabel, heading, type ViewProps } from "./calendar-views";
import { useCalendar } from "./use-calendar";
import { useNow } from "./use-now";
import { canMove } from "./calendar-move";
import { MoveDialog } from "./move-dialog";
import { EventDetails } from "./event-details";
import s from "./calendar-screen.module.css";
import { channelName } from "@/lib/channel-name";

type Panel = "menu" | "plans" | { day: string } | { add: string; slot?: Slot } |
  { group: Event[] } | { edit: Event } | { move: Event; initial: string };

function caption(period: Period, day: string, days: string[], ru: boolean) {
  const first = days[0], last = days[days.length-1];
  if (period==="day") return dateLabel(day,ru,{weekday:"short",day:"numeric",month:"long"});
  if (period==="month") return dateLabel(first,ru,{month:"long"})+" "+first.slice(0,4);
  if (period==="threeMonths") return dateLabel(first,ru,{month:"long"})+" – "+dateLabel(last,ru,{month:"long"}).toLowerCase();
  if (first.slice(0,7)===last.slice(0,7)) return +first.slice(-2)+"–"+dateLabel(last,ru);
  const short = { month:"short",day:"numeric" } as const;
  return (dateLabel(first,ru,short)+" – "+dateLabel(last,ru,short)).replaceAll(".","");
}

export function CalendarScreen() {
  const zone = useWorkspaceTimezone();
  const { workspace } = useAuth();
  const ru = useOptionalI18n()?.locale==="ru";
  const now = useNow();
  const today = calendarDateKey(new Date(now).toISOString(),zone);
  const [period,setPeriod] = useState<Period>("week");
  const [cursor,setCursor] = useState("");
  const [selected,setSelected] = useState("");
  const [ids,setIds] = useState<string[]>([]);
  const [kind,setKind] = useState<Event["kind"]>();
  const [schedule,setSchedule] = useState("");
  const [panel,setPanel] = useState<Panel>();
  const [jump,setJump] = useState("");
  const [message,setMessage] = useState("");
  const days = calendarDays(period,cursor||today);
  const day = selected || cursor || today;
  const { channels, allChannels, schedules, result, failed, partial, loading, refresh, displayCurrency } = useCalendar(days,schedule);
  const networks = useQuery({queryKey:networkKeys.options(),queryFn:telegramChannelNetworksApi.listOptions,enabled:panel==="menu",staleTime:300000});
  const visible = channels.filter(c=>!ids.length || ids.includes(c.id));
  const shown = new Set(visible.map(c=>c.id));
  const data = new Map(days.map(d=>{
    const row = result.get(d);
    return [d,{ events:row?.events.filter(e=>shown.has(e.channelId))??[],slots:row?.slots.filter(e=>shown.has(e.channelId))??[] }];
  }));
  // Today is not pinned: after midnight an open calendar moves on to the new day.
  const go = (d: string) => { setCursor(d===today?"":d); setSelected(""); setMessage(""); };
  const close = () => setPanel(undefined);
  // Paging keeps the date inside the period, so forward and back returns to it.
  const anchor = period==="day" ? day : cursor||today;
  const p: ViewProps = {
    allChannels, partial, withPosts:workspaceCan(workspace?.access,"dashboard.view"), days, day, today, now, ru, period, channels:visible, data, kind,
    select:setSelected, open:group=>setPanel({group}), showDay:d=>setPanel({day:d}),
    add:(add,slot)=>setPanel({add,slot}), canMove:e=>canMove(e,workspace?.access,now),
    move:(move,initial)=>setPanel({move,initial}),
  };
  const kinds = { AD:ru?"Реклама":"Ads", VP:ru?"ВП":"VP", CONTENT:ru?"Посты":"Posts" };
  const periods = { day:ru?"День":"Day", week:ru?"Неделя":"Week", threeWeeks:ru?"3 недели":"3 weeks", month:ru?"Месяц":"Month", threeMonths:ru?"3 месяца":"3 months" };
  const creates = createActionsFor(workspace?.access).filter(a=>["sale","mutual-promotion","post"].includes(a.kind));
  const createHref = (href:string, slot?:Slot) => slot
    ? href+"&"+new URLSearchParams({"create-channel":slot.channelId,"create-at":slot.scheduledAt}) : href;
  const title = ru?"Календарь и посты":"Calendar and posts";
  const here = period==="day" ? today===day : days.includes(today);
  return <div className={s.page}>
    <PageTabHead title={title} emoji="🗓️" color="#23734c" />
    <PageHeader title={title} action={<button className={s.more} aria-label={ru?"Ещё":"More"}
      onClick={()=>{setJump(day);setPanel("menu");}}><Ellipsis/></button>}/>
    <SectionTabs label={title} tabs={[
      {id:"calendar",active:true,label:ru?"Календарь":"Calendar",onSelect:()=>go(today)},
      {id:"posts",active:false,label:kinds.CONTENT,href:"/telegram-posts"},
      {id:"ai",active:false,label:ru?"AI-посты":"AI posts",href:"/telegram-posts?postView=ai-posting"},
    ]}/>
    <div className={s.bar}>
      <button aria-label={ru?"Назад":"Previous period"} onClick={()=>go(shift(period,anchor,-1))}><ChevronLeft size={20}/></button>
      <span><b>{caption(period,day,days,ru)}</b>{!here && <button onClick={()=>go(today)}>{ru?"к сегодня":"Today"}</button>}</span>
      <button aria-label={ru?"Вперёд":"Next period"} onClick={()=>go(shift(period,anchor,1))}><ChevronRight size={20}/></button>
      <Select aria-label={ru?"Сколько показать":"View period"} value={period} onChange={e=>{go(day);setPeriod(e.target.value as Period);}}>
        {Object.entries(periods).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </Select>
    </div>
    {channels.length>1 && <div className={s.channels} role="group" aria-label={ru?"Какие каналы показать":"Channels"}>
      <button aria-pressed={!ids.length} onClick={()=>setIds([])}>{ru?"Все":"All"}</button>
      {channels.map(c=><button key={c.id} aria-label={channelName(c.title)} title={channelName(c.title)} aria-pressed={ids.includes(c.id)}
        onClick={()=>setIds(ids.includes(c.id)?ids.filter(id=>id!==c.id):[...ids,c.id])}><Avatar channel={c}/></button>)}
    </div>}
    {!!ids.length && <p className={s.filter}>{ru?"Только ":"Only "}{visible.length<3?visible.map(c=>channelName(c.title)).join(", "):visible.length} · <button onClick={()=>setIds([])}>{ru?"Показать все":"Show all"}</button></p>}
    {kind && <Button variant="secondary" onClick={()=>setKind(undefined)}>{kinds[kind]} <X size={15}/></Button>}
    {message && <p role="status">{message}</p>}
    {loading && <LoadingState text={ru?"Загружаем календарь…":"Loading calendar…"}/>}
    {partial && <ErrorState text={ru?"Часть данных календаря недоступна":"Some calendar data is unavailable"} onRetry={refresh}/>}
    {failed && <ErrorState text={ru?"Не удалось загрузить календарь":"Calendar unavailable"} onRetry={refresh}/>}
    {!loading && !failed && (visible.length ? <CalendarViews {...p}/> :
      <p>{ru?"Каналов пока нет.":"No channels yet."} <Link href="/telegram-channels">{ru?"Добавить канал":"Add channel"}</Link></p>)}
    {panel==="menu" && <Modal open onClose={close} title={ru?"Что показать":"Filters"}>
      <div className="grid gap-4">
        <SegmentedControl ariaLabel={ru?"Что показать":"Type"} value={kind??""}
          options={Object.entries({"":ru?"Всё":"All",...kinds}).map(([value,label])=>({value,label}))}
          onChange={v=>{setKind((v||undefined) as Event["kind"] | undefined);close();}}/>
        {!!networks.data?.length && <Select aria-label={ru?"Сети":"Networks"} value="" onChange={e=>{
          const network=networks.data?.find(n=>n.id===e.target.value);
          setIds(network?.channels.map(c=>c.id).filter(id=>channels.some(c=>c.id===id))??[]);close();
        }}><option value="">{ru?"Все каналы":"All channels"}</option>{networks.data.map(n=><option data-icon-fallback="🌐" key={n.id} value={n.id}>{n.name}</option>)}</Select>}
        <Select aria-label={ru?"План публикаций":"Publication plan"} value={schedule} onChange={e=>{setSchedule(e.target.value);setIds([]);close();}}>
          <option value="">{ru?"Все планы":"All plans"}</option>{schedules.map(plan=><option data-icon-fallback="🗓️" key={plan.id} value={plan.id}>{plan.name}</option>)}
        </Select>
        <label>{ru?"Перейти к дате":"Jump to date"}<DateInput value={jump} onChange={e=>setJump(e.target.value)}/></label>
        <Button disabled={!jump} onClick={()=>{go(jump);close();}}>{ru?"Показать этот день":"Show this day"}</Button>
        <Button variant="secondary" onClick={()=>setPanel("plans")}>{ru?"Расписание слотов":"Schedules"}</Button>
        <Button variant="secondary" onClick={()=>{refresh();close();}}><RefreshCw size={16}/>{ru?"Обновить данные":"Refresh calendar"}</Button>
      </div>
    </Modal>}
    {panel==="plans" && <PublicationSchedulesModal onClose={close}/>}
    {typeof panel==="object" && ("day" in panel ?
      <Modal open onClose={close} title={heading(panel.day,today,ru)}><ChannelDay d={panel.day} p={p}/></Modal> :
      "add" in panel ? <Modal open onClose={close} title={dateLabel(panel.add,ru)+" "+(panel.slot?.time??"")}>
        <div className="grid gap-3">
          {panel.slot && <b>{channelName(channels.find(c=>c.id===panel.slot?.channelId)?.title)}</b>}
          {creates.map(a=><Link className="nx-btn" data-variant="secondary" key={a.kind} href={createHref(a.href,panel.slot)}>
            <a.Icon size={18}/>{a.kind==="sale"?(ru?"Продать рекламу":"Sell an ad"):a.kind==="post"?(ru?"Добавить пост":"Add post"):(ru?"Добавить ВП":"Add VP")}
          </Link>)}
          {!creates.length && (ru?"Нет прав на создание":"No permission to create publications")}
        </div></Modal> :
      "group" in panel ? <EventDetails p={p} group={panel.group} close={close} edit={edit=>setPanel({edit})}/> :
      "edit" in panel ? <PublicationCalendarEventEditor event={panel.edit} displayCurrency={displayCurrency} onClose={close}/> :
      <MoveDialog event={panel.move} initial={panel.initial} zone={zone} p={p} close={close} done={(d,m)=>{go(d);setMessage(m);close();}}/>)}
  </div>;
}
