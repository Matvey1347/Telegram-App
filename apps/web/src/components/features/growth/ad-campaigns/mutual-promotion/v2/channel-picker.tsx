"use client";

import { channelName } from "@/lib/channel-name";
import { Check, Copy as CopyIcon } from "lucide-react";
import { useState } from "react";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Input } from "@/components/ui/v2/primitives";
import { Avatar, channelsCount, PickRow, useCopy, type Copy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** A long list of channels in one phrase: everything, a whole network, or the first two. */
export function describeChannels(copy: Copy, ids: readonly string[], channels: readonly TelegramChannel[], networks: readonly TelegramChannelNetworkOption[]) {
  const known = new Set(channels.map((channel) => channel.id));
  const same = (list: readonly string[]) => list.length === ids.length && list.every((id) => ids.includes(id));
  if (ids.length > 3 && same([...known])) return copy.say(`Все каналы: ${ids.length}`, `All channels: ${ids.length}`);
  const network = ids.length > 1 && networks.find((item) => same(item.channels.map(({ id }) => id).filter((id) => known.has(id))));
  if (network) return `${network.name}: ${channelsCount(copy, ids.length)}`;
  const titles = ids.map((id) => channelName(channels.find((channel) => channel.id === id)?.title) || "—");
  return titles.length > 3
    ? `${titles.slice(0, 2).join(", ")} ${copy.say("и ещё", "and")} ${titles.length - 2}${copy.say("", " more")}`
    : titles.join(", ");
}

/** Networks on top add and remove all their channels in one tap, the list below corrects them one by one. */
export function ChannelPicker({ channels, networks, value, onChange, same = [], exclude = [] }: {
  channels: readonly TelegramChannel[];
  networks: readonly TelegramChannelNetworkOption[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  /** Channels chosen on another step, offered as one tap. */
  same?: readonly string[];
  /** Channels that already play the opposite role. */
  exclude?: readonly string[];
}) {
  const copy = useCopy();
  const [query, setQuery] = useState("");
  const list = channels.filter((channel) => !exclude.includes(channel.id));
  const ids = list.map((channel) => channel.id);
  const search = query.trim().toLowerCase();
  const shown = list.filter((channel) => `${channel.title} ${channel.username ?? ""}`.toLowerCase().includes(search));
  const chosen = list.filter((channel) => value.includes(channel.id));
  const subscribers = chosen.reduce((sum, channel) => sum + (channel.currentSubscribersCount ?? 0), 0);
  const people = (count: number) => copy.count(count, ["подписчик", "подписчика", "подписчиков"], ["subscriber", "subscribers"]);
  const toggleAll = (group: readonly string[]) => onChange(group.every((id) => value.includes(id))
    ? value.filter((id) => !group.includes(id))
    : [...value, ...group.filter((id) => !value.includes(id))]);
  const chip = (key: string, name: string, group: string[], icon?: TelegramChannelNetworkOption["iconPresentation"]) => {
    const on = group.filter((id) => value.includes(id)).length;
    if (!group.length) return null;
    return <button key={key} type="button" aria-pressed={on === group.length ? true : on ? "mixed" : false} onClick={() => toggleAll(group)}>
      {icon && <span aria-hidden className="flex"><IconAvatar icon={icon} label={name} size="xs" bordered={false} decorative className="!rounded-full !bg-transparent" /></span>}
      {name} <small>{on && on < group.length ? `${on} ${copy.say("из", "of")} ` : ""}{group.length}</small>
    </button>;
  };
  const missing = same.filter((id) => ids.includes(id) && !value.includes(id));
  return <>
    <div role="group" aria-label={copy.say("Выбрать сразу сеть", "Pick a whole network")} className={styles.nets}>
      {chip("all", copy.say("Все", "All"), ids)}
      {networks.map((network) => ({ ...network, ids: network.channels.map(({ id }) => id).filter((id) => ids.includes(id)) }))
        // The built-in network of all channels would repeat the first chip.
        .filter((network) => network.ids.length < ids.length).map((network) => chip(network.id, network.name, network.ids, network.iconPresentation))}
    </div>
    {missing.length > 0 && <button type="button" className={styles.wide} onClick={() => onChange([...value, ...missing])}>
      <CopyIcon size={18} aria-hidden />{copy.say(`Те же каналы, где выйдет у меня: ${same.length}`, `The same channels as on my side: ${same.length}`)}
    </button>}
    {list.length > 12 && <Input value={query} onChange={(event) => setQuery(event.target.value)}
      aria-label={copy.say("Найти канал", "Find a channel")} placeholder={copy.say("Найти канал", "Find a channel")} />}
    <div className={styles.group}>
      {shown.map((channel) => <PickRow key={channel.id} role="checkbox" aria-checked={value.includes(channel.id)}
        left={<Avatar channel name={channel.title} photoUrl={channel.photoUrl} />} title={channelName(channel.title)}
        caption={channel.currentSubscribersCount == null ? undefined : people(channel.currentSubscribersCount)}
        right={<span className={styles.box}>{value.includes(channel.id) && <Check size={16} />}</span>}
        onClick={() => onChange(value.includes(channel.id) ? value.filter((id) => id !== channel.id) : [...value, channel.id])} />)}
      {!shown.length && <p className={styles.hint}>{copy.say("Ничего не нашлось.", "Nothing found.")}</p>}
    </div>
    {chosen.length > 0 && <p aria-live="polite" className={styles.picked}>
      {copy.say("Выбрано", "Chosen")}: {channelsCount(copy, chosen.length)}, {people(subscribers)}
      <button type="button" className={styles.link} onClick={() => onChange([])}>{copy.say("Сбросить", "Clear")}</button>
    </p>}
  </>;
}
