"use client";

import { Eye, TriangleAlert } from "lucide-react";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { inferPlacementNetworks } from "@telegram-system/shared/telegram-placement-networks";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { channelName } from "@/lib/channel-name";
import { ALL_CHANNELS } from "@/lib/features/telegram/exact-network";
import { dealGroupAmount } from "../publication-calendar-deal-groups";
import { formatViewsInThousands } from "../publication-calendar-metrics";
import { Avatar } from "./calendar-avatar";
import { calendarCopy, counted } from "./calendar-copy";
import { isOpenSlot, type Channel, type Event, type Slot } from "./calendar-data";
import { isAhead } from "./calendar-spans";
import s from "./calendar-card.module.css";

const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const views = (n: number, ru: boolean) => ru && n ? formatViewsInThousands(n, "ru-RU") : compact.format(n);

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

function Places({ channels, ids, assignments, networks, vp, leads = false, ru }: { channels: Channel[]; ids?: string[]; assignments?: Event["dealNetworkAssignments"]; networks: TelegramChannelNetworkOption[]; vp: boolean; leads?: boolean; ru: boolean }) {
  if (leads) {
    const active = new Set(ids ?? channels.map(c => c.id));
    const candidates = networks.filter(n => n.id !== ALL_CHANNELS);
    const explicitlyAssigned = new Set((assignments ?? []).filter(a => active.has(a.channelId)).map(a => a.channelId));
    const inferred = inferPlacementNetworks(new Set([...active].filter(id => !explicitlyAssigned.has(id))), candidates, n => n.channels.map(c => c.id), !!ids);
    const matched = new Map<string, Set<string>>();
    for (const {channelId,networkId} of assignments ?? []) {
      if (!active.has(channelId) || !candidates.some(n => n.id === networkId)) continue;
      const members = matched.get(networkId) ?? new Set<string>(); members.add(channelId); matched.set(networkId, members);
    }
    for (const [channelId,network] of inferred) {
      const members = matched.get(network.id) ?? new Set<string>(); members.add(channelId); matched.set(network.id, members);
    }
    const selected = candidates.filter(n => matched.has(n.id));
    const covered = new Set([...matched.values()].flatMap(ids => [...ids]));
    const remaining = channels.filter(c => active.has(c.id) && !covered.has(c.id));
    const unknown = [...active].filter(id => !covered.has(id) && !remaining.some(c => c.id === id)).length;
    const items = [...selected.map(n => {
      const count = matched.get(n.id)!.size;
      return <span key={n.id} className={s.place}><IconAvatar icon={n.iconPresentation} label={n.name} size="xs" plain bordered={false}/>
        <span className={s.networkName}>{n.name}</span>{count < n.channels.length && <span>{count} {ru ? "из" : "of"} {n.channels.length}</span>}</span>;
    }), ...remaining.map(c => <span key={c.id} className={s.place} title={channelName(c.title)}>
      <Avatar channel={c}/><span className={s.networkName}>{channelName(c.title)}</span></span>)];
    const extra = Math.max(0, items.length - 2) + unknown;
    return <span className={s.leadPlaces} title={remaining.map(c => channelName(c.title)).join(", ")}>
      {items.slice(0,extra ? 2 : undefined)}{extra > 0 && <span>+{extra}</span>}</span>;
  }
  const network = matchingNetwork(channels, networks);
  const extra = channels.length > 4 ? channels.length - 3 : 0;
  return <span className={s.places} data-vp-network={Boolean(vp && network)} title={network ? network.name : channels.map(c => channelName(c.title)).join(", ")}>
    {network ? <><IconAvatar icon={network.iconPresentation} label={network.name} size={vp ? "sm" : "xs"} plain bordered={false}/><span className={s.networkName}>{network.name}</span></> : <>
      {channels.slice(0, extra ? 3 : 4).map(c => <Avatar key={c.id} channel={c}/>)}{extra > 0 && "+" + extra}</>}
  </span>;
}

/** What the old calendar showed on a tile: time and name, whose it is, then the money or the VP's result. */
export function CardContent({ group, channels, allChannels = channels, networks, ru, now, results = true }: {
  group: Event[]; channels: Channel[]; allChannels?: Channel[]; networks: TelegramChannelNetworkOption[]; ru: boolean; now: number; results?: boolean;
}) {
  const copy = calendarCopy(ru), first = group[0], { kind, crossPromotionDay: span } = first;
  // What is already out cannot be fixed, so only a release ahead is flagged.
  const ahead = group.filter(e => isAhead(e, now));
  const alert = ahead.some(e => e.conflict) ? copy.overlap : ahead.some(e => e.placement?.violation) ? copy.broken : "";
  const count = channels.length, sum = kind === "AD" ? price(group) : undefined;
  const leads = kind === "AD" && group.some(e => e.leadsDeal || e.payment === "LEADS");
  const composition = leads ? group.find(e => e.dealChannelIds) : undefined;
  const ids = composition?.dealChannelIds;
  const dealChannels = ids ? allChannels.filter(channel => ids.includes(channel.id)) : channels;
  const advertised = [...new Map(group.flatMap(e => e.advertisedChannels ?? []).map(channel => [channel.channelId ?? channel.title, channel])).values()];
  const { observedViews, observedRequests, observedSubscribers }: Partial<Event> = results ? first : {};
  const end = group.at(-1)?.crossPromotionDay?.index;
  return <>
    <span className={s.line}><b>{[...new Set(group.map(e => e.time))].join(" · ")}</b>
      <span className={s.name}>{first.title || copy.untitled}</span>
      {alert && <span role="img" aria-label={alert} title={alert} className={s.alert}><TriangleAlert size={13}/></span>}</span>
    <span className={s.facts} data-kind={kind}>
      {kind !== "CONTENT" && (!first.avatarUrl && first.avatarPresentation
        ? <span className={s.who}><IconAvatar icon={first.avatarPresentation} size="xs" plain bordered={false} decorative/></span>
        : <span className={s.who}><Avatar kind="person" channel={{ id: first.id, title: first.title, photoUrl: first.avatarUrl }}/></span>)}
      {kind === "AD" && <>
        {leads && <span>{ru ? "Залив" : "Leads"}</span>}
        {!leads && count > 1 && <span>{count} {ru ? "кан." : "ch."}</span>}
        {sum ? <b><DisplayMoneyAmounts amounts={sum.amounts}/>{sum.partial && <small> {copy.part}</small>}</b>
          : first.payment === "FREE" && <span>{copy.gift}</span>}
        {(first.payment === "UNPAID" || first.payment === "LEADS" || first.payment === "PARTIALLY_PAID") &&
          <span className="sr-only">{copy.due}</span>}
      </>}
      {leads && advertised.length > 0 && <span>{ru ? "Рекламируем: " : "Advertises: "}</span>}
      {leads && advertised.map((channel, i) => <span className={s.place} key={channel.channelId ?? i} title={channel.title}>
        <Avatar channel={{ id: channel.channelId ?? channel.title, title: channel.title, photoUrl: channel.photoUrl }}/>
        <span className={s.networkName}>{channelName(channel.title)}</span></span>)}
      {kind === "VP" && <span className={s.metrics}>
        <span>{copy.vp}{span && span.count > 1 && " " + span.index + (end !== span.index ? "–" + end : "") + "/" + span.count}</span>
        {observedViews != null && <span title={copy.views}><Eye size={12} aria-label={copy.views}/> {views(observedViews, ru)}</span>}
        {observedRequests != null && <b>{counted(observedRequests, copy.requests, ru)}</b>}
        {observedSubscribers != null && <span title={copy.subscribers}>{observedSubscribers.toLocaleString(ru ? "ru" : "en-GB")} {copy.joined}</span>}
      </span>}
      <Places channels={dealChannels} ids={ids} assignments={composition?.dealNetworkAssignments} networks={networks} vp={kind === "VP"} leads={leads} ru={ru}/>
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
