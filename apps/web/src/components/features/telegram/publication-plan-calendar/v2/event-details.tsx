"use client";

import { useState, type ReactNode } from "react";
import Link from "@/components/navigation/link";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { chosenFormat, duration, formatCheck } from "@/components/features/operations/dashboard/v2/day-calendar-model";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { calendarDateKey } from "../publication-calendar-index";
import { dealGroupAmount } from "../publication-calendar-deal-groups";
import { Avatar } from "./calendar-avatar";
import { matchingNetwork } from "./calendar-card";
import { EventPill, heading, Mosaic, type ViewProps } from "./calendar-views";
import type { Event } from "./calendar-data";
import { isAhead } from "./calendar-spans";
import s from "./calendar-windows.module.css";
import { channelName } from "@/lib/channel-name";

const paid = (group: Event[]) => dealGroupAmount(group.map(e=>({...e,dealAmount:undefined})))?.amounts.filter(m=>Number(m.amount)>0) ?? [];

/** One publication from the calendar: what it is, where, when, and what is usually done with it. */
export function EventDetails({ group, p, close, edit }: {
  group: Event[]; p: ViewProps; close: () => void; edit: (e:Event)=>void;
}) {
  const { ru, today } = p;
  const [showChannels, setShowChannels] = useState(false);
  const zone = useWorkspaceTimezone();
  const first = group[0], { adSaleId, kind } = first;
  const day = calendarDateKey(first.scheduledAt,zone);
  const own = kind==="CONTENT" && group.length>1;
  const title = kind==="AD" ? (ru?"Реклама":"Ad") : kind==="VP" ? (ru?"ВП":"VP") : own ? (ru?"Посты":"Posts") : (ru?"Пост":"Post");
  const nameOf = (e: Event) => channelName((p.allChannels??p.channels).find(c=>c.id===e.channelId)?.title) || e.channelId;
  const avatars = (list: Event[]) => (p.allChannels??p.channels).filter(c=>list.some(e=>e.channelId===c.id));
  const network = matchingNetwork(avatars(group),p.networks??[]);
  const dealChannelIds = group.find(e => e.dealChannelIds)?.dealChannelIds;
  const leads = kind === "AD" && group.some(e => e.leadsDeal || e.payment === "LEADS");
  const postHref = (e: Event) => {
    const path = "/telegram-posts/"+encodeURIComponent(e.channelId);
    return e.status==="PUBLISHED" ? path+"/calendar" : path+"/editor?postId="+encodeURIComponent(e.id);
  };
  const moveLabel = ru?"Перенести":"Reschedule";
  const whole = kind==="VP" ? group.every(p.canMove) : group.length===1 && p.canMove(first);
  const broken = group.find(e=>e.placement?.violation)?.placement;
  const amounts = paid(group);
  const adFormat = (e: Event) => e.placement ? chosenFormat(e.placement,ru) : null;
  const formatOf = adFormat;
  const formats = new Set(group.map(formatOf));
  const facts: [string, ReactNode][] = [[network ? (ru?"Сеть":"Network") : group.length>1?(ru?"Каналы":"Channels"):(ru?"Канал":"Channel"),
    network ? <span className="inline-flex items-center gap-1"><IconAvatar icon={network.iconPresentation} label={network.name} size="xs" plain bordered={false}/>{network.name}</span> : group.map(nameOf).join(", ")]];
  if (leads)
    facts.unshift([ru?"Тип оплаты":"Payment type",ru?"Оплата за заявки":"Pay per request"]);
  if (leads && dealChannelIds?.length) {
    const all = (p.allChannels ?? p.channels).filter(c => dealChannelIds.includes(c.id));
    const missing = dealChannelIds.length - all.length;
    facts.push([ru?"Каналы сделки":"Deal channels", <span key="deal-channels" className="flex flex-wrap gap-2">
      {all.map(c=><span key={c.id} className="inline-flex items-center gap-1"><Avatar channel={c}/>{channelName(c.title)}</span>)}
      {missing > 0 && <span>{ru?"Недоступные каналы: ":"Unavailable channels: "}{missing}</span>}
    </span>]);
  }
  // One deal may run in a different format on each channel.
  if (formats.size>1) facts.push([ru?"Формат":"Format",group.map(e=><div key={e.id}>{nameOf(e)}: {formatOf(e)||"–"}</div>)]);
  else if (formatOf(first)) facts.push([ru?"Формат":"Format",formatOf(first)]);
  if (kind === "AD" && group.every(e=>e.placement?.expectedViews != null)) {
    const expected = group.reduce((sum,e)=>sum+(e.placement?.expectedViews ?? 0),0);
    facts.push([ru?"Прогноз просмотров":"Expected views", expected.toLocaleString(ru?"ru":"en-GB")]);
  }
  const topOf = (e: Event) => {
    const placement = e.placement;
    let top = placement?.actualTopMinutes ?? placement?.projectedTopMinutes ?? e.scheduledTopMinutes;
    const deletion = Date.parse(placement?.plannedDeleteAt ?? "");
    const start = Date.parse(placement?.publishedAt ?? e.scheduledAt);
    if (top == null) {
      if (!placement || placement.publishedAt || placement.reason === "UNPUBLISHED" || !Number.isFinite(deletion) || deletion < start) return null;
      return (ru?"не более ":"up to ") + duration((deletion-start)/60000,ru) + (ru?" по плану":" as planned");
    }
    const estimate = placement?.actualTopMinutes == null;
    if (estimate && Number.isFinite(deletion) && Number.isFinite(start)) top = Math.min(top,Math.max(0,(deletion-start)/60000));
    return duration(top,ru) + (estimate ? (ru?" по расписанию":" based on schedule") : "");
  };
  const tops = group.map(topOf);
  if (kind === "AD" && tops.some(Boolean)) facts.push([ru?"Время в топе":"Time on top",
    new Set(tops).size === 1 ? tops[0] : group.map((e,i)=><div key={e.id}>{nameOf(e)}: {tops[i] ?? (ru?"неизвестно":"unknown")}</div>)]);
  if (amounts.length) facts.push([ru?"Цена":"Price",<DisplayMoneyAmounts key="price" amounts={amounts}/>]);
  // An ad without a post is a choice: another service may publish it. So only a ready post is mentioned.
  if (group.every(e=>e.placement?.hasPost)) facts.push([ru?"Пост":"Post",ru?"готов":"ready"]);
  if (first.crossPromotionDay && first.crossPromotionDay.count>1) facts.push([ru?"День":"Day",first.crossPromotionDay.index+(ru?" из ":" of ")+first.crossPromotionDay.count]);
  for (const [label,value] of [[ru?"Просмотры":"Views",first.observedViews],[ru?"Заявки":"Requests",first.observedRequests],[ru?"Подписчики":"Subscribers",first.observedSubscribers]] as const)
    if (kind==="VP" && value!=null) facts.push([label,Math.round(value).toLocaleString(ru?"ru":"en-GB")]);
  return <Modal open onClose={close} closeLabel={ru?"Закрыть":"Close"} title={title}>
    {!own && <div className={s.head}>{first.avatarUrl ? <Avatar kind="person" channel={{id:first.id,title:first.title,photoUrl:first.avatarUrl}}/> : <Mosaic channels={avatars(group)}/>}
      <div className="min-w-0"><b>{first.title||title}</b><p>{heading(day,today,ru)}, {first.time}</p><EventPill event={first} ru={ru}/></div>
    </div>}
    {group.some(e=>e.conflict && isAhead(e,p.now)) && <div className={s.alert}><b>{ru?"Топ пересекается":"Overlap"}</b>{ru?"В это же время в канале стоит другой выход":"Another publication is planned in the channel at the same time"}</div>}
    {broken && <div className={s.alert} data-past={!group.some(e=>isAhead(e,p.now))}><b>{ru?"Формат нарушен":"Format broken"}</b>{formatCheck(broken,ru).text}</div>}
    {!own && <div className="grid auto-cols-fr grid-flow-col gap-2">
      {whole && <Button onClick={()=>p.move(first,day)}>{moveLabel}</Button>}
      {adSaleId || first.crossPromotionPlanId ?
        <Button variant="secondary" onClick={()=>edit(first)}>{kind==="AD"?(ru?"Открыть сделку":"Open deal"):(ru?"Открыть ВП":"Open VP")}</Button> :
        <Link className="nx-btn" data-variant="secondary" href={postHref(first)}>{ru?"Открыть пост":"Open post"}</Link>}
    </div>}
    {!own && <dl className={s.facts}>{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {network && kind!=="VP" && group.length>1 && <button type="button" className={s.link} onClick={()=>setShowChannels(!showChannels)}>
      {showChannels ? (ru?"Скрыть каналы":"Hide channels") : (ru?"Показать каналы":"Show channels")}</button>}
    {kind!=="VP" && group.length>1 && (!network || showChannels) && <>
      {!own && <h3 className="mt-3 font-[640]">{ru?"Каждый канал отдельно":"Channel by channel"}</h3>}
      {group.map(e=>{
        const text = <span className={s.text}><b>{own ? e.title||title : nameOf(e)}</b>
          <small>{own ? nameOf(e)+" · "+e.time : <>{adFormat(e)}{!!paid([e]).length && <>, <DisplayMoneyAmounts amounts={paid([e])}/></>}</>}</small></span>;
        return <div key={e.id} className={s.row}>{avatars([e]).map(c=><Avatar key={c.id} channel={c}/>)}
          {own ? <Link className="flex min-h-11 min-w-0 flex-1 items-center" href={postHref(e)}>{text}</Link> : text}
          {p.canMove(e) && <button type="button" className={s.link} aria-label={moveLabel+", "+nameOf(e)} onClick={()=>p.move(e,day)}>{moveLabel}</button>}
        </div>;
      })}
    </>}
  </Modal>;
}
