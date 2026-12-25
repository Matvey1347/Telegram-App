"use client";

import Link from "@/components/navigation/link";
import { useCallback, useState, type DragEvent } from "react";
import { Plus } from "lucide-react";
import { Button, Modal, StatusPill } from "@/components/ui/v2/primitives";
import { chosenFormat } from "@/components/features/operations/dashboard/v2/day-calendar-model";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { initials } from "@/lib/initials";
import { TelegramEntityAvatar } from "../../telegram/telegram-entity-avatar";
import { groupDealEvents, dealGroupAmount } from "../publication-calendar-deal-groups";
import { calendarWeek } from "./calendar-week";
import { calendarCopy } from "./calendar-copy";
import { isOpenSlot, offset, type Channel, type Day, type Event, type Period, type Slot } from "./calendar-data";
import s from "./calendar-views.module.css";
import { channelName } from "@/lib/channel-name";

export type ViewProps = {
  withPosts?: boolean;
  ru: boolean; now: number; period: Period; today: string; day: string; days: string[];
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
function counted(n: number, forms: readonly [string,string,string], ru = true) {
  const form = ru ? plural.select(n) : n===1 ? "one" : "other";
  return n+" "+forms[form==="one"?0:form==="few"?1:2];
}
export function Avatar({ channel }: { channel: Channel }) {
  // Same colour for a channel on every screen of the new design.
  let hue = 0;
  for (const char of channel.title) hue = (hue*31 + char.charCodeAt(0)) % 360;
  return <span className={s.avatar}><TelegramEntityAvatar kind="channel" imageUrl={channel.photoUrl} alt="" size="md"
    fallback={<span className={s.letter} style={{background:`hsl(${hue} 45% 32%)`}}>{initials(channel.title)}</span>} /></span>;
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

/** Regular posts come by the dozen every day, so they only fill cells and counters under the "Posts" filter. */
const planned = (p: ViewProps, d: string) => entries(p,d).groups.filter(([e]) => p.kind || e.kind !== "CONTENT");

export function ChannelDay({ p, d, inWindow }: { p: ViewProps; d: string; inWindow?: boolean }) {
  const [more,setMore] = useState(false);
  const { ru, channels } = p;
  const { groups, slots } = entries(p,d);
  return <>
    {channels.slice(0,more ? undefined : 12).map(c => {
      const mine = groups.flat().filter(e => e.channelId === c.id);
      const posts = mine.filter(e => e.kind === "CONTENT");
      const items = [...mine,...slots.filter(slot => slot.channelId === c.id)].sort((a,b) => a.time.localeCompare(b.time));
      return <div key={c.id} className={s.channel}>
        <Link aria-label={channelName(c.title)} href={`/telegram-posts/${c.id}/calendar`}><Avatar channel={c}/></Link>
        <div className="min-w-0"><b>{channelName(c.title)}</b><div className={s.places}>
          {items.map(item => "state" in item ?
            <button key={item.slotId} data-warning={item.top} disabled={!isOpenSlot(item,p.now)}
              onClick={() => { if (isOpenSlot(item,Date.now())) p.add(d,item); }}>
              {item.time}{item.state==="OCCUPIED" ? " · "+calendarCopy(ru).occupied : item.top && (ru ? " топ" : " top")}</button> :
            <button key={item.id} data-kind={tone(item)} data-past={Date.parse(item.scheduledAt)<=p.now} onClick={() => p.open([item])}>
              <b>{item.time}</b> {item.title}</button>)}
          {!p.partial && !items.length && (ru ? "мест для рекламы нет" : "No ad slots")}
        </div>
        {p.withPosts && !p.partial && d >= p.today && !p.kind && <small>{posts.length ? (ru ? "посты: " : "posts: ") + posts.map(e => e.time).join(", ")
          : <span className="text-amber-300">{ru ? "постов нет" : "No posts"}</span>}</small>}</div>
      </div>;
    })}
    {channels.length > 12 && <button className={s.more} onClick={() => setMore(!more)}>{more ? (ru?"Свернуть":"Less") : (ru?"Показать все":"Show all")}</button>}
    {!inWindow && d >= p.today && <Button className="w-full" variant="secondary" onClick={() => p.add(d)}><Plus size={18}/>{ru?"Добавить на ":"Add on "}{dateLabel(d,ru)}</Button>}
  </>;
}

export function CalendarViews(p: ViewProps) {
  const { days, day, period, ru, today } = p;
  const focusDay = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const current = node.querySelector<HTMLElement>('[data-current="true"]');
    if (current) node.scrollLeft = current.getBoundingClientRect().left - node.getBoundingClientRect().left - 6;
  }, []);
  const [choices,setChoices] = useState<{day:string;group:Event[]}[]>([]);
  const [drag,setDrag] = useState<Event>();
  const [over,setOver] = useState("");
  const drop = (dateAt: (e: DragEvent) => string | undefined) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag) return;
      const d = dateAt(e);
      if (d && d >= today) { e.preventDefault(); setOver(d); }
      else setOver("");
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const d = dateAt(e);
      if (drag && d && d >= today) p.move(drag,d);
      setOver(""); setDrag(undefined);
    },
  });
  const week = (dates: string[]) => {
    const start = (new Date(dates[0]).getUTCDay()+6)%7+1;
    const columns = dates.map(day=>({day,...entries(p,day)}));
    const tiles = calendarWeek(columns,!p.kind);
    const copy = calendarCopy(ru);
    // A tile may span several days. Use the full week's seven equal columns,
    // including the empty cells, relative to the scrolled grid in viewport coordinates.
    const dateAt = (e: DragEvent) => {
      const { left, width } = e.currentTarget.getBoundingClientRect();
      return dates[Math.floor((e.clientX-left)*7/width) - (start-1)];
    };
    return <div key={dates[0]} className={s.week} {...drop(dateAt)} data-dragging={!!drag}>
      {columns.map(({day:d,slots,groups},i)=>{
        const free = slots.filter(slot=>isOpenSlot(slot,p.now) && !slot.top).length;
        const report = p.withPosts && !p.partial && d>=today && (!p.kind || p.kind==="CONTENT");
        const posted = report ? new Set(groups.flat().filter(e=>e.kind==="CONTENT").map(e=>e.channelId)).size : 0;
        const missing = p.channels.length-posted;
        const warning = !posted ? copy.noPosts : !p.kind && d===today && missing>0
          ? copy.missing+" "+counted(missing,copy.missingChannels,ru) : "";
        return <section key={d} data-over={over===d} style={{gridColumn:start+i,gridRow:1}} className={s.date}
          data-current={today===d} data-old={d<today} aria-label={dateLabel(d,ru)}>
          <button className={s.head} onClick={()=>p.showDay(d)}>
            <b>{dateLabel(d,ru,{weekday:"short"})} {+d.slice(-2)}</b>
            {free ? <span>{copy.freeCount} {free}</span> : d>=today && <Plus size={15} aria-label={copy.add}/>}
            {report && warning && <span className={s.postHint}>{warning}</span>}
          </button>
        </section>;
      })}
      {tiles.map(({column,end,row,slots,releases,regular=false})=>{
        const d = dates[column];
        const style = {gridColumn:(start+column)+" / span "+(end-column+1),gridRow:row};
        if (slots.length) {
          const occupied = slots.filter(slot=>slot.state==="OCCUPIED").length;
          const available = slots.filter(slot=>isOpenSlot(slot,p.now));
          const top = available.filter(slot=>slot.top).length;
          const free = available.length-top;
          const counts = [free && copy.free+" "+free, occupied && copy.occupied+" "+occupied, top && copy.top+" "+top]
            .filter(Boolean).join(" · ") || copy.past;
          return <button key={slots[0].scheduledAt} style={style} className={s.slot}
            disabled={!available.length} aria-label={slots[0].time+" · "+copy.adSlot+" · "+counts}
            onClick={()=>p.showDay(d)}><b>{slots[0].time}</b> {counts}</button>;
        }
        const group = releases.flatMap(r=>r.group);
        const first = group[0], kind = first.kind;
        const channels = p.channels.filter(c => group.some(e => e.channelId === c.id));
        const movable = releases.length===1 && !regular && (group.length===1 || kind==="VP") && group.every(p.canMove);
        const title = regular ? (ru ? "Обычные посты: " : "Regular posts: ") + group.length : first.title;
        const past = group.every(e => Date.parse(e.scheduledAt) <= p.now);
        const formats = [...new Set(group.map(e=>e.placement && chosenFormat(e.placement,ru)).filter(Boolean))].join(", ");
        const alert = group.some(e=>e.conflict) ? (ru?"топ пересекается":"overlap") :
          group.some(e=>e.placement?.violation) ? (ru?"формат нарушен":"format broken") : "";
        return <button key={first.id} style={style} className={s.event} data-kind={tone(first)} data-regular={regular}
          data-past={past} draggable={movable} title={title}
          onDragStart={e => { if (movable) { e.dataTransfer.setData("text/plain",first.id); setDrag(first); } }}
          onDragEnd={() => { setDrag(undefined); setOver(""); }} onClick={() => releases.length>1 ? setChoices(releases) : p.open(group)}>
          <span className={s.time}>{[...new Set(releases.map(r=>r.group[0].time))].join(" · ")}{regular && group.at(-1)?.time!==first.time && <small>{group.at(-1)?.time}</small>}</span>
          <Mosaic channels={channels}/>
          <span className={s.info}><b>{title || (ru?"Без названия":"Untitled")}</b><small>
            {alert && <><strong>{alert}</strong> · </>}
            {channels.length > 1 ? (ru?counted(channels.length,["канал","канала","каналов"]):channels.length+" channels") : channelName(channels[0]?.title)}
            {formats && " · " + formats}
          </small></span>
          {!regular && <EventPill event={first} ru={ru}/>}
        </button>;
      })}
    </div>;
  };
  const strip = period==="day", compact = period==="threeMonths";
  const grid = (dates: string[]) => <div className={s.grid} data-strip={strip}>
    {!strip && Array.from({length:7},(_,i)=><small key={i}>{dateLabel(offset("2024-01-01",i),ru,{weekday:"short"})}</small>)}
    {dates.map((d,i)=>{
      const groups = planned(p,d);
      return <button key={d} {...drop(()=>d)} data-over={over===d} data-old={d<today} data-current={d===today}
        style={!i ? {gridColumnStart:(new Date(d).getUTCDay()+6)%7+1}:undefined}
        aria-current={day===d?"date":undefined} aria-label={dateLabel(d,ru)+": "+groups.length} onClick={()=>p.select(d)}>
        {strip && <small>{dateLabel(d,ru,{weekday:"short"})}</small>}<b>{+d.slice(-2)}</b>
        <span className={s.dots}>{groups.slice(0,strip?3:4).map(([e])=><i key={e.id} data-kind={tone(e)}/>)}</span>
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
      {choices.map(({day,group})=><Button className="w-full mb-2" variant="secondary" key={group[0].id}
        onClick={()=>{setChoices([]);p.open(group);}}>{dateLabel(day,ru)} · {group[0].time} · {p.channels.filter(c=>group.some(e=>e.channelId===c.id)).map(c=>channelName(c.title)).join(", ")}</Button>)}
    </Modal>}
  </>;
}
