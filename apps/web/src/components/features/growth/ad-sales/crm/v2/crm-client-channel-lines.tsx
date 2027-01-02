"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramAdvertiserChannel } from "@telegram-system/shared";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { clientChannelsKey, clientRegionalGridsKey } from "../crm-client-link-text";
import { useCrmSalesCopy } from "../crm-sales-copy";
import { regionalGridName } from "../regional-channel-names";

/** One line per regional grid, then one per channel that is in none of them. */
export function ClientChannelLines({ advertiserId, channels }: { advertiserId: string; channels: TelegramAdvertiserChannel[] }) {
  const t = useCrmSalesCopy();
  const grids = useQuery({
    queryKey: clientRegionalGridsKey(advertiserId),
    queryFn: () => telegramAdSalesApi.listRegionalGrids(advertiserId),
    staleTime: 60_000,
    retry: false,
  });
  // The long list would flash before it folds into a grid.
  if (grids.isPending) return <span className="text-neutral-500">{t("crmDetails.loading")}</span>;
  const live = new Map(channels.map((channel) => [channel.id, channel]));
  const shown = (grids.data ?? []).flatMap(({ id, entries }) => {
    const members = entries.flatMap((entry) => live.get(entry.channelId) ?? []);
    const main = live.get(entries.find((entry) => entry.isPrimary)?.channelId ?? "") ?? members[0];
    return main ? [{ id, main, members }] : [];
  });
  const inGrid = new Set(shown.flatMap(({ members }) => members.map((channel) => channel.id)));
  return <ul className="space-y-1">
    {shown.map(({ id, main, members }) => <GridLine key={id} advertiserId={advertiserId} main={main}
      name={t("crmDetails.grid", { name: regionalGridName([main, ...members.filter((channel) => channel !== main)].map((channel) => channel.title)) })} />)}
    {channels.filter((channel) => !inGrid.has(channel.id)).map((channel) => <Line key={channel.id} name={channelName(channel.title)} photoUrl={channel.photoUrl} />)}
  </ul>;
}

/** Channels added as a grid have no saved picture; only the main one is asked for, each read is a call to Telegram. */
function GridLine({ advertiserId, main, name }: { advertiserId: string; main: TelegramAdvertiserChannel; name: string }) {
  const page = useQuery({
    queryKey: [...clientChannelsKey(advertiserId), "pages", main.id],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannelPages(advertiserId, main.id),
    enabled: !main.photoUrl,
    // No picture may be a passing failure: the next opening of the card asks again.
    staleTime: (query) => query.state.data?.some(({ photoUrl }) => photoUrl) ? 10 * 60_000 : 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return <Line name={name} avatarName={channelName(main.title)} photoUrl={main.photoUrl ?? page.data?.find(({ channelId }) => channelId === main.id)?.photoUrl} />;
}

function Line({ name, avatarName = name, photoUrl }: { name: string; avatarName?: string; photoUrl?: string | null }) {
  return <li className="flex min-w-0 items-center gap-2"><StepAvatar channel size="sm" name={avatarName} url={photoUrl} /><span className="min-w-0 wrap-anywhere">{name}</span></li>;
}
