"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramAdSale } from "@telegram-system/shared";
import { Eye, FileText, Forward, MessageCircle, Smile } from "lucide-react";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import { telegramChannelNetworksApi } from "@/lib/api";
import { ALL_CHANNELS, exactNetwork } from "@/lib/features/telegram/exact-network";
import { extractFirstEmoji } from "@/lib/features/telegram/telegram-post-title";
import { networkKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { useDealText } from "../../use-deal-text";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";
import { sumAdSalePostMetric } from "../ad-sale-post-metrics";
import { SummaryAvatar, SummaryChannels, SummaryEmoji, SummaryIcon, SummaryValue } from "./new-sale/summary-value";

type Placement = TelegramAdSale["placements"][number];
type Channel = { id: string; title: string; photoUrl?: string | null };

/** The channels of the deal, or the network made of exactly them. */
export function DealChannels({ sold, knownIds }: { sold: Channel[]; /** Every channel of ours the window knows. */ knownIds: string[] }) {
  const { t } = useI18n();
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions,
    staleTime: 5 * 60_000, enabled: sold.length > 1 });
  const network = exactNetwork(sold.map(({ id }) => id), knownIds, (networks.data ?? []).filter(({ id }) => id !== ALL_CHANNELS));
  const titles = sold.map(({ title }) => title);
  if (network) return <SummaryValue icon={network.iconPresentation ? <SummaryEmoji icon={network.iconPresentation} name={network.name} />
    : <SummaryChannels channels={sold} />}>{network.name}</SummaryValue>;
  return <SummaryValue icon={<SummaryChannels channels={sold} />}>
    {titles.length > 3 ? t("newSale.andMore", { names: titles.slice(0, 2).join(", "), count: titles.length - 2 }) : titles.join(", ")}</SummaryValue>;
}

/** The client's channels these placements lead to; an API without their pictures gives only the names. */
export function advertisedBy(sale: TelegramAdSale, shown: Placement[]) {
  const ids = new Set(shown.map(({ id }) => id));
  return sale.advertisedChannels?.filter(({ placementIds }) => placementIds.some((id) => ids.has(id)))
    ?? [...new Set(shown.flatMap(({ advertisedChannel }) => advertisedChannel ?? []))].map((title) => ({ title, photoUrl: null }));
}

export function AdvertisedChannels({ channels }: { channels: { title: string; photoUrl: string | null }[] }) {
  return <div className="grid min-w-0 gap-1.5">{channels.map(({ title, photoUrl }, index) =>
    <SummaryValue truncate key={index} icon={<SummaryAvatar channel name={title} url={photoUrl} />}>{title}</SummaryValue>)}</div>;
}

/** Names the system gave to a post nobody named. */
const STAND_INS = ["Advertising post", "Post"];

/** The name of a post, or the first line of its text. */
function postName({ managedPost, telegramPost }: Placement) {
  const title = managedPost?.title?.trim();
  if (title && !STAND_INS.includes(title)) return title;
  const line = telegramPreviewPlainText(managedPost?.text ?? telegramPost?.text ?? "").split("\n").find((part) => part.trim())?.trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 120).trimEnd()}…` : line;
}

/** The posts of the deal by name. A name with its own emoji needs no other picture. */
export function DealPosts({ shown }: { shown: Placement[] }) {
  const { t } = useI18n();
  const linked = shown.filter(hasLinkedPlacementPost);
  const names = [...new Set(linked.map(postName))].filter(Boolean);
  const listed = names.length > 3 ? [t("newSale.andMore", { names: names.slice(0, 2).join(", "), count: names.length - 2 })] : names;
  const rows = listed.length ? listed : linked.length === shown.length ? [t("newSale.postReady")] : [];
  // Only some placements have a post: how many is said under the names.
  if (linked.length < shown.length) rows.push(t("newSale.ofTotal", { count: linked.length, total: shown.length }));
  return <div className="grid min-w-0 gap-1.5">{rows.map((name) =>
    <SummaryValue truncate key={name} icon={!extractFirstEmoji(name) && <SummaryIcon Icon={FileText} />}>{name}</SummaryValue>)}</div>;
}

const METRICS = [["views", "viewsCount", Eye], ["reactions", "reactionsCount", Smile],
  ["comments", "commentsCount", MessageCircle], ["forwards", "forwardsCount", Forward]] as const;

/** What the ad has gathered, in one line: the words are for a pointer and a screen reader. */
export function DealActivity({ sale }: { sale: TelegramAdSale }) {
  const { t } = useDealText(), { locale } = useI18n();
  return <section aria-label={t("dealCard.metrics.title")} className="nx-review">
    <header className="flex-wrap !gap-y-1 !py-1.5"><b>{t("dealCard.metrics.title")}</b>
      <dl className="flex items-center gap-3.5 tabular-nums">{METRICS.map(([key, field, Icon]) => {
        const label = t(`dealCard.metrics.${key}`);
        return <div key={key} title={label} className="flex items-center gap-1">
          <dt><SummaryIcon Icon={Icon} /><i className="sr-only">{label}</i></dt>
          <dd>{sumAdSalePostMetric(sale, field).toLocaleString(locale)}</dd></div>;
      })}</dl></header>
  </section>;
}
