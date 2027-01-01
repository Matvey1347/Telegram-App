"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramAdvertiserChannel, TelegramAdvertiserChannelPage } from "@telegram-system/shared";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { Button } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { useAppearance } from "@/providers/appearance-provider";
import { ClientLeadPrice } from "./crm-client-channel-price";
import { AddClientChannel, ClientChannelCard } from "./crm-client-channel";
import { AddLinkForm, LinkRow } from "./crm-client-link-row";
import { clientChannelsKey, clientLinksKey, clientRegionalGridsKey, failureOf, useLinkText } from "./crm-client-link-text";
import { RegionalChannelsForm } from "./regional-channels-form";
import { RegionalGrids } from "./regional-grids";

type Props = { advertiserId: string; canEdit: boolean; compact?: boolean; onBusyChange?: (busy: boolean) => void };

/** The channels a client advertises and their links, with when each one last went out. */
export function CrmClientLinks(props: Props) {
  return useAppearance().appearance.design === "v2" ? <ClientLinks {...props} /> : null;
}

function ClientLinks({ advertiserId, canEdit, compact = false, onBusyChange }: Props) {
  const { t } = useLinkText();
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [addingRegional, setAddingRegional] = useState(false);
  const [regionalBusy, setRegionalBusy] = useState(false);
  const links = useQuery({
    queryKey: [...clientLinksKey(advertiserId), archived],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId, archived),
  });
  const channels = useQuery({
    queryKey: [...clientChannelsKey(advertiserId), archived],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannels(advertiserId, archived),
  });
  const grids = useQuery({
    queryKey: clientRegionalGridsKey(advertiserId),
    queryFn: () => telegramAdSalesApi.listRegionalGrids(advertiserId),
    enabled: !archived && Boolean(channels.data) && (canEdit || Boolean(channels.data?.length)),
    staleTime: 60_000,
    retry: false,
  });
  // Telegram's pages are slower than our own list, so the list does not wait for them.
  const pagesKey = [...clientChannelsKey(advertiserId), "pages"];
  const pages = useQuery({
    queryKey: pagesKey,
    queryFn: async () => {
      const current = await telegramAdSalesApi.listAdvertiserChannelPages(advertiserId);
      const live = queryClient.getQueryData<TelegramAdvertiserChannel[]>([...clientChannelsKey(advertiserId), false]);
      const liveIds = new Set(live?.map(channel => channel.id));
      const previous = queryClient.getQueryData<TelegramAdvertiserChannelPage[]>(pagesKey) ?? [];
      const merged = new Map(previous.filter((page) => liveIds.has(page.channelId)).map((page) => [page.channelId, page]));
      for (const page of current) if (liveIds.has(page.channelId)) merged.set(page.channelId, page);
      return [...merged.values()];
    },
    enabled: !archived && Boolean(channels.data?.length),
    staleTime: (query) => channels.data?.every((channel) => query.state.data?.some((page) => page.channelId === channel.id)) ? 10 * 60_000 : 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const pageOf = (id: string) => archived || !pages.data ? undefined : pages.data.find((page) => page.channelId === id) ?? null;
  // An API without channels answers 404: its links are shown as one list.
  const plain = failureOf(channels.error)?.status === 404;
  const loading = links.isPending || channels.isPending;
  const failed = links.isError || (channels.isError && !plain);
  // An API without client links answers 404 too: nothing to show and nothing to press.
  if (!archived && !links.data && (loading || failureOf(links.error)?.status === 404)) return null;

  const cards = new Set(channels.data?.map((channel) => channel.id));
  // A channel's card has only its live links: one archived on its own is listed here, whatever became of its channel.
  const loose = links.data?.filter((link) => !link.channelId || link.archivedAt || (!loading && !cards.has(link.channelId))) ?? [];
  const texts = plain
    ? { title: "crmClients.links.title", empty: "crmClients.links.empty" } as const
    : { title: "crmClients.channels.title", empty: "crmClients.channels.empty" } as const;

  return (
    <section className="space-y-3 border-t border-neutral-800 pt-4">
      <ClientLeadPrice advertiserId={advertiserId} canEdit={canEdit} compact={compact} />
      <SegmentedControl tabs disabled={regionalBusy} ariaLabel={t(texts.title)} value={archived ? "archive" : "active"} onChange={(value) => setArchived(value === "archive")} options={[
        { value: "active", label: t("crmClients.links.active") },
        { value: "archive", label: t("crmClients.links.archiveTab") },
      ]} />
      {loading ? <p className="text-xs text-neutral-500">{t("crmClients.links.loading")}</p> : null}
      {failed ? <p role="alert" className="text-xs text-amber-200">{t("crmClients.links.loadFailed")}</p> : null}
      {!loading && !failed && !cards.size && !loose.length ? (
        <p className="text-xs text-neutral-500">{t(archived ? "crmClients.links.emptyArchive" : texts.empty)}</p>
      ) : null}
      {canEdit && !archived && !loading && !plain && channels.data ? <div className="space-y-2">
        {!regionalBusy && <AddClientChannel key={advertiserId} advertiserId={advertiserId} />}
        {grids.isSuccess && <Button type="button" variant="secondary" disabled={regionalBusy} onClick={() => setAddingRegional(!addingRegional)}>{t("crmClients.regional.add")}</Button>}
        {addingRegional && <RegionalChannelsForm advertiserId={advertiserId} existingUrls={links.data?.map(link => link.url)} onDone={() => setAddingRegional(false)} onBusyChange={busy => { setRegionalBusy(busy); onBusyChange?.(busy); }} />}
      </div> : null}
      {!archived && grids.isError && failureOf(grids.error)?.status !== 404 && <p role="alert" className="text-xs text-amber-200">{t("crmClients.links.loadFailed")}</p>}
      {!archived && grids.isSuccess && Boolean(grids.data.length) && <RegionalGrids advertiserId={advertiserId} canEdit={canEdit && !regionalBusy} />}
      {channels.data?.length ? (
        <ul className="space-y-2">
          {channels.data.map((channel) => (
            <ClientChannelCard key={channel.id} channel={channel} page={pageOf(channel.id)} canEdit={canEdit && !regionalBusy} archived={archived} />
          ))}
        </ul>
      ) : null}
      {loose.length ? (
        <>
          {plain ? null : <h4 className="text-xs font-semibold text-neutral-400">{t(archived ? "crmClients.links.title" : "crmClients.channels.loose")}</h4>}
          <ul className="space-y-2">
            {loose.map((link) => (
              <li key={link.id} className="rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2">
                <LinkRow link={link} canEdit={canEdit} archived={archived} inChannel={false} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {canEdit && !archived && !loading && plain ? <AddLinkForm advertiserId={advertiserId} /> : null}
    </section>
  );
}
