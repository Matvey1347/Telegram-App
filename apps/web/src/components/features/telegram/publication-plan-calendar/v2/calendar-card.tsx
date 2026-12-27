"use client";

import { Eye, TriangleAlert } from "lucide-react";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { channelName } from "@/lib/channel-name";
import { dealGroupAmount } from "../publication-calendar-deal-groups";
import { formatViewsInThousands } from "../publication-calendar-metrics";
import { Avatar } from "./calendar-avatar";
import { calendarCopy, counted } from "./calendar-copy";
import { isOpenSlot, type Channel, type Event, type Slot } from "./calendar-data";
import s from "./calendar-card.module.css";

const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const views = (n: number, ru: boolean) => ru && n ? formatViewsInThousands(n) : compact.format(n);

/** One tile, one price: a single placement shows its own share, several show the deal or their part of it. */
function price(group: Event[]) {
  const [first] = group, own = first.placementAmount ?? first.dealAmount;
  const amount = group.length > 1 ? dealGroupAmount(group) : own && { amounts: [own], partial: false };
  const amounts = amount?.amounts.filter(m => Number(m.amount) > 0) ?? [];
  return amounts.length ? { amounts, partial: amount?.partial } : undefined;
}

/** Where it goes out, small: the network's own picture when the set is exactly that network. */
export function matchingNetwork(channels: Channel[], networks: TelegramChannelNetworkOption[]) {
  return channels.length > 1 ? networks.find(n => n.channels.length === channels.length
    && n.channels.every(({ id }) => channels.some(c => c.id === id)))
    : undefined;
}

function Places({ channels, networks }: { channels: Channel[]; networks: TelegramChannelNetworkOption[] }) {
  const network = matchingNetwork(channels, networks);
  const extra = channels.length > 4 ? channels.length - 3 : 0;
  return <span className={s.places} title={network ? network.name : channels.map(c => channelName(c.title)).join(", ")}>
    {network ? <><IconAvatar icon={network.iconPresentation} label={network.name} size="xs" plain bordered={false}/>{network.name}</> : <>
      {channels.slice(0, extra ? 3 : 4).map(c => <Avatar key={c.id} channel={c}/>)}{extra > 0 && "+" + extra}</>}
  </span>;
}

/** What the old calendar showed on a tile: time and name, whose it is, then the money or the VP's result. */
export function CardContent({ group, channels, networks, ru }: {
  group: Event[]; channels: Channel[]; networks: TelegramChannelNetworkOption[]; ru: boolean;
}) {
  const copy = calendarCopy(ru), first = group[0], { kind, crossPromotionDay: span } = first;
  const alert = group.some(e => e.conflict) ? copy.overlap : group.some(e => e.placement?.violation) ? copy.broken : "";
  const count = channels.length, sum = kind === "AD" ? price(group) : undefined;
  const { observedViews, observedRequests, observedSubscribers } = first;
  return <>
    <span className={s.line}><b>{[...new Set(group.map(e => e.time))].join(" · ")}</b>
      <span className={s.name}>{first.title || copy.untitled}</span>
      {alert && <span role="img" aria-label={alert} title={alert} className={s.alert}><TriangleAlert size={13}/></span>}</span>
    <span className={s.facts}>
      {kind !== "CONTENT" && (!first.avatarUrl && first.avatarPresentation
        ? <span className={s.who}><IconAvatar icon={first.avatarPresentation} size="xs" plain bordered={false} decorative/></span>
        : <span className={s.who}><Avatar kind="person" channel={{ id: first.id, title: first.title, photoUrl: first.avatarUrl }}/></span>)}
      {kind === "AD" && <>
        {count > 1 && <span>{count} {ru ? "кан." : "ch."}</span>}
        {sum ? <b><DisplayMoneyAmounts amounts={sum.amounts}/>{sum.partial && <small> {copy.part}</small>}</b>
          : first.payment === "FREE" && <span>{copy.gift}</span>}
        {(first.payment === "UNPAID" || first.payment === "LEADS" || first.payment === "PARTIALLY_PAID") &&
          <span className="sr-only">{copy.due}</span>}
      </>}
      {kind === "VP" && <>
        <span>{copy.vp}{span && span.count > 1 && " " + span.index + "/" + span.count}</span>
        {observedViews != null && <span title={copy.views}><Eye size={12} aria-label={copy.views}/> {views(observedViews, ru)}</span>}
        {observedRequests != null && <b>{counted(observedRequests, copy.requests, ru)}</b>}
        {observedSubscribers != null && <span title={copy.subscribers}>{observedSubscribers.toLocaleString(ru ? "ru" : "en-GB")} {copy.joined}</span>}
      </>}
      <Places channels={channels} networks={networks}/>
    </span>
  </>;
}

/** A time for ads without an ad: one quiet line, whatever happened on its channels. */
export function SlotLine({ slots, now, ru, onClick }: { slots: Slot[]; now: number; ru: boolean; onClick: () => void }) {
  const copy = calendarCopy(ru);
  const open = slots.filter(slot => isOpenSlot(slot, now)), top = open.filter(slot => slot.top).length;
  const counts = ([[copy.free, open.length - top], [copy.top, top],
    [copy.occupied, slots.filter(slot => slot.state === "OCCUPIED").length]] as const)
    .filter(([, n]) => n).map(([label, n]) => label + " " + n);
  const all = slots[0].time + " · " + copy.adSlot + " · " + (counts.join(" · ") || copy.past);
  return <button className={s.slot} disabled={!open.length} aria-label={all} title={all} onClick={onClick}>
    {slots[0].time} {open.length || slots.every(slot => slot.state === "OCCUPIED") ? counts[0] : copy.unsold}</button>;
}
