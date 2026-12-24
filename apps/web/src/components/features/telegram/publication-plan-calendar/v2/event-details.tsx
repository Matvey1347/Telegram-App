"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { calendarDateKey, calendarDisplayTime } from "../publication-calendar-index";
import { dealGroupAmount } from "../publication-calendar-deal-groups";
import { Avatar, EventPill, formatAd, heading, Mosaic, type ViewProps } from "./calendar-views";
import type { Event } from "./calendar-data";
import s from "./calendar-windows.module.css";

const paid = (group: Event[]) => dealGroupAmount(group.map(e=>({...e,dealAmount:undefined})))?.amounts.filter(m=>Number(m.amount)>0) ?? [];

/** One publication from the calendar: what it is, where, when, and what is usually done with it. */
export function EventDetails({ group, p, close, edit }: {
  group: Event[]; p: ViewProps; close: () => void; edit: (e:Event)=>void;
}) {
  const { ru, today } = p;
  const { workspace } = useAuth();
  const zone = useWorkspaceTimezone();
  const first = group[0], { adSaleId, kind } = first;
  const sale = useQuery({
    queryKey: telegramAdSalesKeys.detail(adSaleId??"none"),
    queryFn:()=>telegramAdSalesApi.getSale(adSaleId!),
    enabled:!!adSaleId && workspaceCan(workspace?.access,"adSales.sales.view"), retry:false,
  });
  const day = calendarDateKey(first.scheduledAt,zone);
  const own = kind==="CONTENT" && group.length>1;
  const title = kind==="AD" ? (ru?"Реклама":"Ad") : kind==="VP" ? (ru?"ВП":"VP") : own ? (ru?"Посты":"Posts") : (ru?"Пост":"Post");
  const nameOf = (e: Event) => (p.allChannels??p.channels).find(c=>c.id===e.channelId)?.title ?? e.channelId;
  const avatars = (list: Event[]) => (p.allChannels??p.channels).filter(c=>list.some(e=>e.channelId===c.id));
  const hasPost = (e: Event) => {
    const placement = sale.data?.placements.find(item=>item.id===e.id);
    return placement ? !!(placement.managedPostId||placement.telegramPostId) : e.placement?.hasPost;
  };
  const postHref = (e: Event) => {
    const path = "/telegram-posts/"+encodeURIComponent(e.channelId);
    return e.status==="PUBLISHED" ? path+"/calendar" : path+"/editor?postId="+encodeURIComponent(e.id);
  };
  const moveLabel = ru?"Перенести":"Reschedule";
  const whole = kind==="VP" ? group.every(p.canMove) : group.length===1 && p.canMove(first);
  const broken = group.find(e=>e.placement?.violation)?.placement;
  const posts = group.map(hasPost);
  const amounts = paid(group);
  const formatOf = (e: Event) => {
    const format = formatAd(e), top = e.placement?.topMinutes;
    return format && top ? format+(ru?", в топе до ":", on top until ")+calendarDisplayTime(new Date(Date.parse(e.scheduledAt)+top*60000).toISOString(),zone) : format;
  };
  const formats = new Set(group.map(formatOf));
  const facts: [string, ReactNode][] = [[group.length>1?(ru?"Каналы":"Channels"):(ru?"Канал":"Channel"),group.map(nameOf).join(", ")]];
  // One deal may run in a different format on each channel.
  if (formats.size>1) facts.push([ru?"Формат":"Format",group.map(e=><div key={e.id}>{nameOf(e)}: {formatOf(e)||"–"}</div>)]);
  else if (formatOf(first)) facts.push([ru?"Формат":"Format",formatOf(first)]);
  if (amounts.length) facts.push([ru?"Цена":"Price",<DisplayMoneyAmounts key="price" amounts={amounts}/>]);
  if (posts.includes(false)) facts.push([ru?"Пост":"Post",<span key="post" className="text-amber-300">{ru?"ещё нет":"not yet"}</span>]);
  else if (posts.every(Boolean)) facts.push([ru?"Пост":"Post",ru?"готов":"ready"]);
  if (first.crossPromotionDay && first.crossPromotionDay.count>1) facts.push([ru?"День":"Day",first.crossPromotionDay.index+(ru?" из ":" of ")+first.crossPromotionDay.count]);
  for (const [label,value] of [[ru?"Просмотры":"Views",first.observedViews],[ru?"Заявки":"Requests",first.observedRequests],[ru?"Подписчики":"Subscribers",first.observedSubscribers]] as const)
    if (kind==="VP" && value!=null) facts.push([label,Math.round(value).toLocaleString(ru?"ru":"en-GB")]);
  return <Modal open onClose={close} closeLabel={ru?"Закрыть":"Close"} title={title}>
    {!own && <div className={s.head}><Mosaic channels={avatars(group)}/>
      <div className="min-w-0"><b>{first.title||title}</b><p>{heading(day,today,ru)}, {first.time}</p><EventPill event={first} ru={ru}/></div>
    </div>}
    {group.some(e=>e.conflict) && <div className={s.alert}><b>{ru?"Топ пересекается":"Overlap"}</b>{ru?"В это же время в канале стоит другой выход":"Another publication is planned in the channel at the same time"}</div>}
    {broken && <div className={s.alert}><b>{ru?"Формат нарушен":"Format broken"}</b>{broken.reason==="TOP_SHORT" ? (ru?"Пост был в топе меньше обещанного":"The post was on top for less than promised") :
      broken.reason==="FEED_SHORT" ? (ru?"Пост убрали из ленты раньше обещанного":"The post left the feed earlier than promised") : ""}</div>}
    {!own && <div className="grid auto-cols-fr grid-flow-col gap-2">
      {whole && <Button onClick={()=>p.move(first,day)}>{moveLabel}</Button>}
      {adSaleId || first.crossPromotionPlanId ?
        <Button variant="secondary" onClick={()=>edit(first)}>{kind==="AD"?(ru?"Открыть сделку":"Open deal"):(ru?"Открыть ВП":"Open VP")}</Button> :
        <Link className="nx-btn" data-variant="secondary" href={postHref(first)}>{ru?"Открыть пост":"Open post"}</Link>}
    </div>}
    {!own && <dl className={s.facts}>{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {kind!=="VP" && group.length>1 && <>
      {!own && <h3 className="mt-3 font-[640]">{ru?"Каждый канал отдельно":"Channel by channel"}</h3>}
      {group.map(e=>{
        const text = <span className={s.text}><b>{own ? e.title||title : nameOf(e)}</b>
          <small>{own ? nameOf(e)+" · "+e.time : <>{formatAd(e)}{!!paid([e]).length && <>, <DisplayMoneyAmounts amounts={paid([e])}/></>}</>}</small></span>;
        return <div key={e.id} className={s.row}>{avatars([e]).map(c=><Avatar key={c.id} channel={c}/>)}
          {own ? <Link className="flex min-h-11 min-w-0 flex-1 items-center" href={postHref(e)}>{text}</Link> : text}
          {p.canMove(e) && <button type="button" className={s.link} aria-label={moveLabel+", "+nameOf(e)} onClick={()=>p.move(e,day)}>{moveLabel}</button>}
        </div>;
      })}
    </>}
  </Modal>;
}
