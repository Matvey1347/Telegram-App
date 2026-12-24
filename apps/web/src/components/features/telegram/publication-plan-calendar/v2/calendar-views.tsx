"use client";

import Link from "@/components/navigation/link";
import { useState, type DragEvent } from "react";
import { Plus } from "lucide-react";
import { Button, StatusPill } from "@/components/ui/v2/primitives";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { TelegramEntityAvatar } from "../../telegram/telegram-entity-avatar";
import { groupDealEvents, dealGroupAmount } from "../publication-calendar-deal-groups";
import { offset, type Channel, type Day, type Event, type Period, type Slot } from "./calendar-data";
import s from "./calendar-views.module.css";

export type ViewProps = {
  withPosts?: boolean;
  ru: boolean; period: Period; today: string; day: string; days: string[];
  channels: Channel[]; allChannels?: Channel[]; partial?: boolean; data: Map<string, Day>; kind?: Event["kind"];
  select: (day: string) => void; showDay: (day: string) => void;
  open: (group: Event[]) => void; add: (day: string, slot?: Slot) => void;
  canMove: (event: Event) => boolean; move: (event: Event, day: string) => void;
};

export function dateLabel(d: string, ru: boolean, options: Intl.DateTimeFormatOptions = { day:"numeric", month:"long" }) {
  const value = new Date(d).toLocaleDateString(ru ? "ru" : "en-GB", { ...options, timeZone:"UTC" });
  return value[0].toUpperCase() + value.slice(1);
}
export function heading(d: string, today: string, ru: boolean) {
  const word = d === today ? (ru ? "Сегодня" : "Today") : d === offset(today,1)
    ? (ru ? "Завтра" : "Tomorrow") : dateLabel(d,ru,{weekday:"long"});
  return word + ", " + dateLabel(d,ru);
}
const plural = new Intl.PluralRules("ru");
function counted(n: number, forms: [string,string,string]) {
  const form = plural.select(n);
  return n+" "+forms[form==="one"?0:form==="few"?1:2];
}
export function Avatar({ channel }: { channel: Channel }) {
  return <TelegramEntityAvatar kind="channel" imageUrl={channel.photoUrl} alt="" size="md"
    fallback={<b>{channel.title.slice(0,1)}</b>} />;
}
export function formatAd(e: Event) {
  const p = e.placement;
  if (!p || p.topMinutes == null) return "";
  return p.topMinutes / 60 + "/" + (p.permanent ? "∞" : p.feedHours ?? "–");
}

function entries(p: ViewProps, d: string) {
  const day = p.data.get(d);
  return {
    groups: groupDealEvents(day?.events.filter(e => !p.kind || e.kind === p.kind) ?? [], true),
    slots: p.partial || p.kind === "CONTENT" ? [] : day?.slots ?? [],
  };
}

export function ChannelDay({ p, d }: { p: ViewProps; d: string }) {
  const [more,setMore] = useState(false);
  const { ru, channels } = p;
  const { groups, slots } = entries(p,d);
  return <>
    {channels.slice(0,more ? undefined : 12).map(c => {
      const mine = groups.flat().filter(e => e.channelId === c.id);
      const posts = mine.filter(e => e.kind === "CONTENT");
      const items = [...mine,...slots.filter(slot => slot.channelId === c.id)].sort((a,b) => a.time.localeCompare(b.time));
      return <div key={c.id} className={s.channel}>
        <Link aria-label={c.title} href={`/telegram-posts/${c.id}/calendar`}><Avatar channel={c}/></Link>
        <div className="min-w-0"><b>{c.title}</b><div className={s.places}>
          {items.map(item => "state" in item ?
            <button key={item.slotId} data-warning={item.top} onClick={() => p.add(d,item)}>
              {item.time}{item.top && (ru ? " топ" : " top")}</button> :
            <button key={item.id} data-kind={item.kind} onClick={() => p.open([item])}>
              <b>{item.time}</b> {item.title}</button>)}
          {!p.partial && !items.length && (ru ? "мест для рекламы нет" : "No ad slots")}
        </div>
        {!p.partial && d >= p.today && !p.kind && <small>{posts.length ? (ru ? "посты: " : "posts: ") + posts.map(e => e.time).join(", ")
          : (ru ? "постов нет" : "No posts")}</small>}</div>
      </div>;
    })}
    {channels.length > 12 && <button className={s.more} onClick={() => setMore(!more)}>{more ? (ru?"Свернуть":"Less") : (ru?"Показать все":"Show all")}</button>}
    {d >= p.today && <Button className="w-full" variant="secondary" onClick={() => p.add(d)}><Plus size={18}/>{ru?"Добавить на ":"Add on "}{dateLabel(d,ru)}</Button>}
  </>;
}

export function CalendarViews(p: ViewProps) {
  const { days, day, period, ru, today } = p;
  const [past,setPast] = useState(false);
  const [expanded,setExpanded] = useState<string[]>([]);
  const [drag,setDrag] = useState<Event>();
  const [over,setOver] = useState("");
  const drop = (d: string) => ({
    "data-over": over === d,
    onDragOver: (e: DragEvent) => { if (drag && d >= today) { e.preventDefault(); setOver(d); } },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (drag && d >= today) p.move(drag,d);
      setOver(""); setDrag(undefined);
    },
  });
  const list = (d: string) => {
    const { groups,slots } = entries(p,d);
    const free = slots.filter(slot => !slot.top).length;
    const posts = p.kind ? [] : groups.flat().filter(e => e.kind === "CONTENT");
    const rows = posts.length ? groups.filter(([e]) => e.kind !== "CONTENT") : groups;
    const all = expanded.includes(d);
    const missing = p.channels.length - new Set(posts.map(e=>e.channelId)).size;
    const showEmpty = !p.partial && p.withPosts && d>=today && (!p.kind || p.kind==="CONTENT") &&
      !groups.some(([e])=>e.kind==="CONTENT");
    const row = (group: Event[], regular = false) => {
      const first = group[0], kind = first.kind;
      const channels = p.channels.filter(c => group.some(e => e.channelId === c.id));
      const movable = !regular && (group.length === 1 || kind === "VP") && group.every(p.canMove);
      const title = regular ? (ru ? "Обычные посты: " : "Regular posts: ") + group.length : first.title;
      const conflict = group.some(e => e.conflict || e.placement?.violation);
      const due = first.payment==="UNPAID" || first.payment==="PARTIALLY_PAID";
      const adLabel = first.payment==="PARTIALLY_PAID" ? (ru?"частично":"Partial") : due ? (ru?"не оплачено":"Unpaid") :
        first.payment ? (ru?"оплачено":"Paid") : (ru?"Реклама":"Ad");
      const label = kind === "AD" ? adLabel : kind === "VP" ? (ru?"ВП":"VP") : (ru?"пост":"post");
      return <button key={first.id} className={s.event} data-kind={due?"due":kind} data-regular={regular}
        data-past={d < today || first.status === "PUBLISHED"} draggable={movable}
        onDragStart={e => { if (movable) { e.dataTransfer.setData("text/plain",first.id); setDrag(first); } }}
        onDragEnd={() => { setDrag(undefined); setOver(""); }} onClick={() => p.open(group)}>
        <span className={s.time}>{first.time}{regular && group.length>1 && <small>{group.at(-1)?.time}</small>}</span>
        <span className={s.mosaic}>{channels.slice(0,4).map(c => <Avatar key={c.id} channel={c}/>)}</span>
        <span className={s.info}><b>{title || label}</b><small>
          {conflict && <strong>{ru?"Пересечение · ":"Conflict · "}</strong>}
          {!p.partial && regular && d===today && missing>0 && <span className="text-amber-300">{ru?"нет у ":"missing in "}{missing} · </span>}
          {channels.length > 1 ? (ru?counted(channels.length,["канал","канала","каналов"]):channels.length+" channels") : channels[0]?.title}
          {formatAd(first) && " · " + formatAd(first)}
        </small></span>
        {!regular && <StatusPill value={label} tone={due?"waiting":kind==="AD"?"paid":kind==="VP"?"vp":"info"}/>}
      </button>;
    };
    return <section key={d} {...drop(d)} className={s.date} data-current={today===d} data-old={d<today} aria-label={dateLabel(d,ru)}>
      <div className={s.head}><h2><span>{heading(d,today,ru)}</span><span>{dateLabel(d,ru,{weekday:"short"})} <b>{+d.slice(-2)}</b></span></h2>
        {d>=today && <button onClick={() => p.showDay(d)}>{free ? (ru?"свободно ":"free ")+free : (ru?"добавить":"add")}</button>}
      </div>
      {rows.slice(0,all?undefined:8).map(group => row(group))}
      {rows.length>8 && <button className={s.more} onClick={() => setExpanded(all?expanded.filter(x=>x!==d):[...expanded,d])}>
        {all ? (ru?"Свернуть":"Less") : (ru?"Ещё ":"More ")+(rows.length-8)}</button>}
      {!!posts.length && row(posts,true)}
      {showEmpty && <button className={s.event} data-kind="empty" onClick={()=>p.showDay(d)}>
        <span className={s.time}/><span className={s.mosaic}>{p.channels.slice(0,4).map(c=><Avatar key={c.id} channel={c}/>)}</span>
        <span className={s.info}><b>{ru?"Постов нет":"No posts"}</b><small>{ru?counted(missing,["канал","канала","каналов"]):missing+" channels"}</small></span><small>{ru?"добавить":"add"}</small>
      </button>}
      {!p.partial && !showEmpty && !groups.length && <p>{d<today ? (ru?"Ничего не было":"Nothing published") : (ru?"Ничего не выходит":"Nothing scheduled")}</p>}
    </section>;
  };
  if (period==="week") {
    const old = days.filter(d=>d<today);
    const cut = days.includes(today) && old.length>0;
    const count = old.reduce((n,d)=>n+entries(p,d).groups.length,0);
    return <div className={s.week} data-cut={cut&&!past}>
      {cut && <button className={s.more} aria-expanded={past} onClick={()=>setPast(!past)}>
        {past ? (ru?"Спрятать прошедшие дни":"Hide past days") : (ru?"Прошедшие дни: ":"Past days: ")+(count ? (ru?counted(count,["выход","выхода","выходов"]):count+" releases") : ru?"пусто":"empty")}</button>}
      {days.map(list)}
    </div>;
  }
  const strip = period==="day", compact = period==="threeMonths";
  const grid = (dates: string[]) => <div className={s.grid} data-strip={strip} data-large={!strip&&!compact}>
    {!strip && Array.from({length:7},(_,i)=><small key={i}>{dateLabel(offset("2024-01-01",i),ru,{weekday:"short"})}</small>)}
    {dates.map((d,i)=>{
      const { groups } = entries(p,d);
      return <button key={d} {...drop(d)} data-old={d<today} data-current={d===today}
        style={!i ? {gridColumnStart:(new Date(d).getUTCDay()+6)%7+1}:undefined}
        aria-current={day===d?"date":undefined} aria-label={dateLabel(d,ru)+": "+groups.length} onClick={()=>p.select(d)}>
        {strip && <small>{dateLabel(d,ru,{weekday:"short"})}</small>}<b>{+d.slice(-2)}</b>
        <span className={s.dots}>{groups.slice(0,strip?3:4).map(([e])=><i key={e.id} data-kind={e.payment==="UNPAID"||e.payment==="PARTIALLY_PAID"?"due":e.kind}/>)}</span>
        {!strip&&!compact && <span className={s.lines}>{groups.slice(0,2).map(([e])=><span key={e.id} data-kind={e.payment==="UNPAID"||e.payment==="PARTIALLY_PAID"?"due":e.kind}>{e.time} {e.title}</span>)}
          {groups.length>2 && <small>{ru?"ещё ":"more "}{groups.length-2}</small>}</span>}
      </button>;
    })}
  </div>;
  if (strip) return <>{grid(days)}<ChannelDay p={p} d={day}/></>;
  const sales = !p.partial && period==="month" ? days.flatMap(d=>entries(p,d).groups.flat().filter(e=>e.placementAmount)) : [];
  const total = sales.length && dealGroupAmount(sales.map(e=>({...e,dealAmount:undefined})));
  return <>
    {compact ? <div className={s.months}>{days.filter(d=>d.endsWith("-01")).map(m=>
      <div key={m}><h2>{dateLabel(m,ru,{month:"long"})}</h2>{grid(days.filter(d=>d.slice(0,7)===m.slice(0,7)))}</div>)}</div> : grid(days)}
    {!!total && <p>{ru?"Реклама этого месяца: продано на ":"Ads sold this month: "}<DisplayMoneyAmounts amounts={total.amounts}/></p>}
    {list(day)}
  </>;
}
