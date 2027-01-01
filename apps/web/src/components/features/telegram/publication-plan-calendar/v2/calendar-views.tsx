"use client";

import Link from "@/components/navigation/link";
import { useCallback, useEffect, useState, type DragEvent } from "react";
import { Plus } from "lucide-react";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { Button, Modal, StatusPill } from "@/components/ui/v2/primitives";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { groupDealEvents, dealGroupAmount } from "../publication-calendar-deal-groups";
import { Avatar } from "./calendar-avatar";
import { CardContent, SlotLine } from "./calendar-card";
import { calendarCopy } from "./calendar-copy";
import { isOpenSlot, offset, type Channel, type Day, type Event, type Period, type Slot } from "./calendar-data";
import { isAhead, longVp, weekSpans, type Card, type Span } from "./calendar-spans";
import s from "./calendar-views.module.css";
import { channelName } from "@/lib/channel-name";

export type ViewProps = {
  withPosts?: boolean;
  ru: boolean; now: number; period: Period; today: string; day: string; days: string[];
  channels: Channel[]; allChannels?: Channel[]; partial?: boolean; networks?: TelegramChannelNetworkOption[]; data: Map<string, Day>; kind?: Event["kind"];
  select: (day: string) => void; showDay: (day: string) => void;
  open: (group: Event[]) => void;
  /** Left out for a reader who may create nothing; free places are then only shown. */
  add?: (day: string, slot?: Slot) => void;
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
export function Mosaic({ channels }: { channels: Channel[] }) {
  const extra = channels.length > 4 ? channels.length-3 : 0;
  return <span className={s.mosaic} data-count={Math.min(4,channels.length)}>
    {channels.slice(0,extra ? 3 : 4).map(c => <Avatar key={c.id} channel={c}/>)}{extra>0 && <span className={s.extra}>+{extra}</span>}
  </span>;
}
const isDue = (e: Event) => !!e.payment && ["UNPAID","PARTIALLY_PAID","LEADS"].includes(e.payment);
const tone = (e: Event) => isDue(e) ? "due" : e.kind;
const PAYMENT = {
  FREE:["бесплатно","Free"], LEADS:["заявки не оплачены","Requests unpaid"], PARTIALLY_PAID:["получено частично","Partial"],
  UNPAID:["не оплачено","Unpaid"], PAID:["получено","Paid"], OVERPAID:["получено","Paid"],
};
export function EventPill({ event, ru }: { event: Event; ru: boolean }) {
  const [text, english] = event.kind==="VP" ? ["ВП","VP"] : event.kind==="CONTENT" ? ["пост","post"] :
    event.payment ? PAYMENT[event.payment] : ["Реклама","Ad"];
  return <StatusPill value={ru?text:english} tone={isDue(event)?"waiting":event.kind==="VP"?"vp":event.kind==="AD" && event.payment!=="FREE"?"paid":"info"}/>;
}

function entries(p: ViewProps, d: string) {
  const day = p.data.get(d);
  return {
    groups: groupDealEvents(day?.events.filter(e => !p.kind || e.kind === p.kind) ?? [], true),
    slots: p.partial || p.kind === "CONTENT" ? [] : day?.slots ?? [],
  };
}

/** The calendar is about ads and VP. Regular posts appear only under the "Posts" filter. */
function planned(p: ViewProps, d: string) {
  const cards = new Map<string, Card>();
  for (const group of entries(p, d).groups) {
    const [event] = group;
    if (!p.kind && event.kind === "CONTENT") continue;
    const vpKey = longVp([group]) ?? event.publicationId;
    const key = event.kind === "VP" && event.crossPromotionPlanId && vpKey
      ? JSON.stringify(["vp", event.crossPromotionPlanId, vpKey]) : `event:${event.id}`;
    const releases = cards.get(key) ?? [];
    releases.push(group);
    cards.set(key, releases);
  }
  return [...cards.values()];
}

export function ChannelDay({ p, d, inWindow }: { p: ViewProps; d: string; inWindow?: boolean }) {
  const [more,setMore] = useState(false);
  const { ru, channels } = p;
  const { groups, slots } = entries(p,d);
  const grouped = new Map(groups.flatMap(group => group.map(event => [event.id, group] as const)));
  const shownChannels = channels.slice(0,more ? undefined : 12);
  const firstShown = new Map(groups.flatMap(group => {
    const channel = shownChannels.find(c => group.some(event => event.channelId === c.id));
    const first = group.find(event => event.channelId === channel?.id);
    return first ? group.map(event => [event.id, first.id] as const) : [];
  }));
  return <>
    {shownChannels.map(c => {
      const mine = groups.flat().filter(e => e.channelId === c.id);
      const posts = mine.filter(e => e.kind === "CONTENT");
      const items = [...mine,...slots.filter(slot => slot.channelId === c.id)].sort((a,b) => a.time.localeCompare(b.time));
      return <div key={c.id} className={s.channel}>
        <Link aria-label={channelName(c.title)} href={`/telegram-posts/${c.id}/calendar`}><Avatar channel={c}/></Link>
        <div className="min-w-0"><b>{channelName(c.title)}</b><div className={s.places}>
          {items.map(item => "state" in item ?
            <button key={item.slotId} data-warning={item.top} disabled={!p.add || !isOpenSlot(item,p.now)}
              onClick={() => { if (isOpenSlot(item,Date.now())) p.add?.(d,item); }}>
              {item.time}{item.state==="OCCUPIED" ? " · "+calendarCopy(ru).occupied : item.top && (ru ? " топ" : " top")}</button> :
            <button key={item.id} data-kind={tone(item)} data-past={Date.parse(item.scheduledAt)<=p.now} onClick={() => p.open(item.leadsDeal || item.payment === "LEADS" ? grouped.get(item.id) ?? [item] : [item])}>
              {item.kind === "AD" && (item.leadsDeal || item.payment === "LEADS") && firstShown.get(item.id) === item.id ? <CardContent group={grouped.get(item.id) ?? [item]}
                channels={p.channels.filter(channel => (grouped.get(item.id) ?? [item]).some(event => event.channelId === channel.id))}
                allChannels={p.allChannels ?? p.channels} networks={p.networks ?? []} ru={ru} now={p.now}/> : <><b>{item.time}</b> {item.title}{item.kind === "AD" && (item.leadsDeal || item.payment === "LEADS") && <> · <span>{ru ? "Залив" : "Leads"}</span></>}</>}</button>)}
          {!p.partial && !items.length && (ru ? "мест для рекламы нет" : "No ad slots")}
        </div>
        {p.withPosts && !p.partial && d >= p.today && !p.kind && <small>{posts.length ? (ru ? "посты: " : "posts: ") + posts.map(e => e.time).join(", ")
          : <span className="text-amber-300">{ru ? "постов нет" : "No posts"}</span>}</small>}</div>
      </div>;
    })}
    {channels.length > 12 && <button className={s.more} onClick={() => setMore(!more)}>{more ? (ru?"Свернуть":"Less") : (ru?"Показать все":"Show all")}</button>}
    {!inWindow && p.add && d >= p.today && <Button className="w-full" variant="secondary" onClick={() => p.add?.(d)}><Plus size={18}/>{ru?"Добавить на ":"Add on "}{dateLabel(d,ru)}</Button>}
  </>;
}

export function CalendarViews(p: ViewProps) {
  const { days, day, period, ru, today } = p;
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia("(max-width: 600px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const focusDay = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const current = node.querySelector<HTMLElement>('[data-current="true"]');
    if (current && narrow) current.scrollIntoView?.({ block:"nearest" });
    else if (current) node.scrollLeft = current.getBoundingClientRect().left - node.getBoundingClientRect().left - 6;
  }, [narrow]);
  const [choices,setChoices] = useState<Event[][]>([]);
  const [drag,setDrag] = useState<Event>();
  const [over,setOver] = useState("");
  const drop = (d: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag) return;
      if (d >= today) { e.preventDefault(); setOver(d); }
      else setOver("");
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (drag && d >= today) p.move(drag,d);
      setOver(""); setDrag(undefined);
    },
  });
  const dayOf = (e: Event) => days.find(d=>p.data.get(d)?.events.includes(e)) ?? "";
  // The result belongs to the whole VP, so only its first tile on the screen carries it.
  const starts = new Map<string, Event>();
  for (const d of days) for (const item of planned(p,d)) {
    const plan = longVp(item);
    if (plan && !starts.has(plan)) starts.set(plan,item[0][0]);
  }
  const card = (releases: Card, span?: Span) => {
    const group = releases.flat(), first = group[0], plan = longVp(releases);
    const movable = releases.length===1 && (group.length===1 || first.kind==="VP") && group.every(p.canMove);
    return <button key={first.id} className={s.event} data-kind={first.kind} data-due={isDue(first)} title={first.title}
      style={span && { gridRow:span.lane+2, width:`calc(${span.days*100}% + ${(span.days-1)*8}px)` }} data-days={span?.days}
      data-alert={group.some(e=>e.conflict && isAhead(e,p.now))} data-past={!group.some(e=>isAhead(e,p.now))} draggable={movable}
      onDragStart={e => { if (movable) { e.dataTransfer.setData("text/plain",first.id); setDrag(first); } }}
      onDragEnd={() => { setDrag(undefined); setOver(""); }} onClick={() => releases.length>1 ? setChoices(releases) : p.open(group)}>
      <CardContent group={group} channels={p.channels.filter(c=>group.some(e=>e.channelId===c.id))} allChannels={p.allChannels ?? p.channels} networks={p.networks??[]} ru={ru} now={p.now}
        results={!plan || starts.get(plan)===first}/>
    </button>;
  };
  const week = (dates: string[]) => {
    const { spans, lanes } = weekSpans(dates.map(d=>planned(p,d)));
    return <div key={dates[0]} className={s.week} data-dragging={!!drag} style={{gridTemplateRows:`auto ${lanes ? `repeat(${lanes},auto) ` : ""}1fr`}}>
    {dates.map((d,i)=>{
      const copy = calendarCopy(ru), { slots } = entries(p,d);
      const free = slots.filter(slot=>isOpenSlot(slot,p.now) && !slot.top).length;
      const cards = planned(p, d);
      const joined = spans.filter(span=>span.from<=i && i<span.from+span.days).map(({card:c})=>longVp(c));
      const empty = p.withPosts && !p.partial && d>=today && p.kind==="CONTENT" && !cards.length;
      const times = new Map<string, Slot[]>();
      for (const slot of slots) times.set(slot.scheduledAt,[...times.get(slot.scheduledAt)??[],slot]);
      const rows = [...cards.filter(c=>!joined.includes(longVp(c) ?? "")).map(releases=>({ time:releases[0][0].time, node:card(releases) })),
        ...(narrow ? cards : []).filter(c=>joined.includes(longVp(c) ?? "") && !spans.some(span=>span.from===i && longVp(span.card)===longVp(c)))
          .map(releases=>({ time:releases[0][0].time, node:<div className={s.mobileContinuation} key={releases[0][0].id}>{card(releases)}</div> })),
        ...[...times.values()].map(row=>({ time:row[0].time,
          node:<SlotLine key={row[0].scheduledAt} slots={row} now={p.now} ru={ru} onClick={()=>p.showDay(d)}/> }))];
      return <section key={d} {...drop(d)} data-over={over===d} style={{gridColumnStart:(new Date(d).getUTCDay()+6)%7+1}}
        className={s.date} data-current={today===d} data-old={d<today} aria-label={dateLabel(d,ru)}>
        <button className={s.head} onClick={()=>p.showDay(d)}>
          <b>{dateLabel(d,ru,{weekday:"short"})} {+d.slice(-2)}</b>
          {free ? <span>{copy.freeCount} {free}</span> : p.add && d>=today && <Plus size={15} aria-label={copy.add}/>}
          {empty && <span className={s.postHint}>{copy.noPosts}</span>}
        </button>
        {spans.filter(span=>span.from===i).map(span=>card(span.card,span))}
        <div className={s.rest} style={{gridRow:lanes+2}}>{rows.sort((a,b)=>a.time.localeCompare(b.time)).map(row=>row.node)}</div>
      </section>;
    })}
  </div>;
  };
  const strip = period==="day", compact = period==="threeMonths";
  const grid = (dates: string[]) => <div className={s.grid} data-strip={strip}>
    {!strip && Array.from({length:7},(_,i)=><small key={i}>{dateLabel(offset("2024-01-01",i),ru,{weekday:"short"})}</small>)}
    {dates.map((d,i)=>{
      const groups = planned(p,d);
      return <button key={d} {...drop(d)} data-over={over===d} data-old={d<today} data-current={d===today}
        style={!i ? {gridColumnStart:(new Date(d).getUTCDay()+6)%7+1}:undefined}
        aria-current={day===d?"date":undefined} aria-label={dateLabel(d,ru)+": "+groups.length} onClick={()=>p.select(d)}>
        {strip && <small>{dateLabel(d,ru,{weekday:"short"})}</small>}<b>{+d.slice(-2)}</b>
        <span className={s.dots}>{groups.slice(0,strip?3:4).map(([[e]])=><i key={e.id} data-kind={tone(e)}/>)}</span>
      </button>;
    })}
  </div>;
  if (strip) return <>{grid(days)}<ChannelDay p={p} d={day}/></>;
  const sales = !p.partial && period==="month" ? days.flatMap(d=>entries(p,d).groups.flat().filter(e=>e.placementAmount)) : [];
  const total = sales.length && dealGroupAmount(sales.map(e=>({...e,dealAmount:undefined})));
  const weeks: string[][] = [];
  for (const d of days) {
    if (!weeks.length || new Date(d).getUTCDay()===1) weeks.push([]);
    weeks.at(-1)!.push(d);
  }
  return <>
    {compact ? <div className={s.months}>{days.filter(d=>d.endsWith("-01")).map(m=>
      <div key={m}><h2>{dateLabel(m,ru,{month:"long"})}</h2>{grid(days.filter(d=>d.slice(0,7)===m.slice(0,7)))}</div>)}</div> : <div key={days[0]} ref={focusDay} className={s.scroller}>{weeks.map(week)}</div>}
    {!!total && <p className="mb-3 text-sm text-neutral-500">{ru?"Реклама этого месяца: продано на ":"Ads sold this month: "}<DisplayMoneyAmounts amounts={total.amounts}/></p>}
    {compact && <ChannelDay p={p} d={day}/>}
    {!!choices.length && <Modal open onClose={()=>setChoices([])} closeLabel={ru?"Закрыть":"Close"} title={calendarCopy(ru).releases}>
      {choices.map(group=><Button className="w-full mb-2" variant="secondary" key={group[0].id}
        onClick={()=>{setChoices([]);p.open(group);}}>{dayOf(choices[0][0])!==dayOf(choices.at(-1)![0]) && dateLabel(dayOf(group[0]),ru)+", "}{group[0].time} · {p.channels.filter(c=>group.some(e=>e.channelId===c.id)).map(c=>channelName(c.title)).join(", ")}</Button>)}
    </Modal>}
  </>;
}
