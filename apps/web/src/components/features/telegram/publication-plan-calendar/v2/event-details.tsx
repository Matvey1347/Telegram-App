"use client";

import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { calendarDateKey } from "../publication-calendar-index";
import { EventMarker } from "../publication-calendar-slot-modal";
import { Avatar, dateLabel, formatAd, type ViewProps } from "./calendar-views";
import type { Event } from "./calendar-data";
import { channelName } from "@/lib/channel-name";

export function EventDetails({ group, p, close, edit }: {
  group: Event[]; p: ViewProps; close: () => void; edit: (e:Event)=>void;
}) {
  const { ru } = p;
  const { workspace } = useAuth();
  const zone = useWorkspaceTimezone();
  const { adSaleId, kind } = group[0];
  const sale = useQuery({
    queryKey: telegramAdSalesKeys.detail(adSaleId??"none"),
    queryFn:()=>telegramAdSalesApi.getSale(adSaleId!),
    enabled:!!adSaleId && workspaceCan(workspace?.access,"adSales.sales.view"), retry:false,
  });
  const title = kind==="AD" ? (ru?"Реклама":"Ad") : kind==="VP" ? (ru?"ВП":"VP") : (ru?"Посты":"Posts");
  const vp = kind==="VP" && !!group[0].crossPromotionPlanId;
  const publishers = group.map(e=>channelName(p.channels.find(c=>c.id===e.channelId)?.title)||e.channelId);
  return <Modal open onClose={close} title={title}>
    {(vp ? group.slice(0,1) : group).map(e=>{
      const channel = p.channels.find(c=>c.id===e.channelId);
      const day = calendarDateKey(e.scheduledAt,zone);
      const placement = sale.data?.placements.find(item=>item.id===e.id);
      const post = !!(placement?.managedPostId||placement?.telegramPostId);
      const path = "/telegram-posts/"+encodeURIComponent(e.channelId);
      return <section key={e.id} className="grid gap-3 border-b border-neutral-800 py-4">
        <div className="flex items-center gap-3">{channel && <Avatar channel={channel}/>}
          <div className="min-w-0 wrap-anywhere"><b>{e.title||title}</b><p>{vp ? publishers.join(", ") : channelName(channel?.title)} · {dateLabel(day,ru)}, {e.time}</p></div>
        </div>
        {kind!=="CONTENT" && <EventMarker event={e}/>}
        {formatAd(e) && <p>{ru?"Формат":"Format"} · {formatAd(e)}</p>}
        {placement && <p>{post?(ru?"Пост готов":"Post ready"):(ru?"Нет поста":"No post")}</p>}
        {(e.conflict||e.placement?.violation||(vp && group.some(item=>item.conflict))) && <p className="text-rose-300">{ru?"Пересечение или нарушение формата":"Conflict or format violation"}</p>}
        <div className="flex flex-wrap gap-2">
          {(vp ? group.every(p.canMove) : p.canMove(e)) && <Button onClick={()=>p.move(e,day)}>{ru?"Перенести":"Reschedule"}</Button>}
          {e.adSaleId || e.crossPromotionPlanId ?
            <Button variant="secondary" onClick={()=>edit(e)}>{kind==="AD"?(ru?"Открыть сделку":"Open deal"):(ru?"Открыть ВП":"Open VP")}</Button> :
            <Link className="nx-btn" data-variant="secondary" href={e.status==="PUBLISHED"?path+"/calendar":path+"/editor?postId="+encodeURIComponent(e.id)}>
              {ru?"Открыть пост":"Open post"}</Link>}
        </div>
      </section>;
    })}
  </Modal>;
}
