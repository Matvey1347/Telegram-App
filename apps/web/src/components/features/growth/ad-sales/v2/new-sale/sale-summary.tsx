import type { ReactNode } from "react";
import { Ban, Banknote, Bot, CalendarCheck, CalendarClock, Clock, FileClock, FileText, Gift, Link2, Megaphone, Tag, UserPlus, UserRound, Users, Wallet } from "lucide-react";
import { normalizeClientLink, type TelegramAdvertiser, type TelegramAdvertiserLink } from "@telegram-system/shared";
import type { Account, ResolvedEmoji, TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import type { useI18n } from "@/providers/i18n-provider";
import { formatLabel } from "../../ad-format-choice";
import { ownLinkCount, placementLinkId } from "../../ad-sale-client-link";
import { adSaleOriginOptions } from "../../ad-sale-origin";
import { payLeadsSummary } from "../../pay-leads-model";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { heldPost, postValue } from "./sale-post";
import type { SaleStepId } from "./sale-problems";
import { counted, dayLabel, type NewSale } from "./shared";
import { channelName } from "@/lib/channel-name";
import { SummaryAvatar, SummaryChannels, SummaryEmoji, SummaryIcon, SummaryValue } from "./summary-value";
import { postLeadsTo } from "./post-link";

type Rows = readonly (readonly [label: string, value: ReactNode])[];

type Member = { user: { name: string }; avatarPresentation?: ResolvedEmoji | null };

/** The picture of an origin: its emoji, or the logo of the marketplace. */
export function originIcon(origin: string): ResolvedEmoji | null {
  const option = adSaleOriginOptions.find(item => item.value === origin);
  if (option?.iconUrl) return { type: "image", id: option.value, url: option.iconUrl, name: option.label };
  return option?.iconEmoji ? { type: "unicode", value: option.iconEmoji } : null;
}

/** What the review shows for each question: exactly the values that will be sent. */
export function saleSummary({ sale, i18n, accounts, channels, networks, timezone, member, sellerNote, initialAdvertiser, clientLinks = [] }: {
  sale: NewSale; i18n: ReturnType<typeof useI18n>; accounts: Account[]; channels: TelegramChannel[]; networks: TelegramChannelNetwork[];
  clientLinks?: TelegramAdvertiserLink[];
  /** `sellerNote`: what the seller's row says while there is no member to show, such as «You» or that the name did not load. */
  timezone: string; member?: Member; sellerNote?: string | null; initialAdvertiser?: TelegramAdvertiser | null;
}): Record<SaleStepId, Rows> {
  const { t } = i18n, today = channelLocalDateKey(new Date(), timezone);
  const money = (value: number) => moneyLabel(value, sale.unknownAccount ? "" : sale.paymentCurrency, i18n.locale);
  const client = [sale.selectedAdvertiser, initialAdvertiser].find(item => item && item.id === sale.selectedAdvertiserId);
  const type = sale.leads ? "adSale.leads" : sale.externalSale ? "newSale.externalChannels" : "newSale.ownChannels";
  const chosen = channels.filter(channel => sale.effectiveChannelIds.includes(channel.id));
  const titles = chosen.map(channel => channelName(channel.title));
  // The system "All" network is not a name the user gave, and one channel is always called by its own.
  const network = networks.find(item => item.systemKey !== "ALL" && titles.length > 1 && item.channels.length === titles.length &&
    item.channels.every(channel => sale.effectiveChannelIds.includes(channel.id)));
  const where = titles.length > 3 && titles.length === channels.length ? t("newSale.allChannels", { count: titles.length })
    : network ? `${network.name}: ${counted(i18n, "channels", titles.length)}`
      : titles.length > 3 ? t("newSale.andMore", { names: titles.slice(0, 2).join(", "), count: titles.length - 2 }) : titles.join(", ");
  const outings = [...new Set(sale.placements.map(item => [
    `${dayLabel(i18n, item.date, today)} ${item.time}`,
    adProductLabel(formatLabel(sale.productsByChannelId[item.channelId]?.find(product => product.id === item.productId)?.name ?? "", item.topMinutes), i18n.locale === "ru"),
  ].filter(Boolean).join(" · ")))];
  const lead = payLeadsSummary(sale.leadPricing.price, { lead: sale.leadPricing.count });
  const link = sale.clientLink && sale.clientLink.advertiserId === sale.selectedAdvertiserId ? sale.clientLink : null;
  const ownLinks = link ? ownLinkCount(link, sale.placements.map(item => item.key)) : 0;
  const account = accounts.find(item => item.id === sale.accountId);
  // Without a post a placement is either left without one on purpose, or gets it later: also when nothing was chosen.
  const total = sale.placements.length, given = sale.placements.filter(item => item.telegramPostId || hasPlacementPostContent(item.managedPostDraft));
  const none = sale.placements.filter(item => !given.includes(item) && item.postSource === "none"), later = sale.placements.filter(item => !given.includes(item) && !none.includes(item));
  const [source, ...others] = [...new Set(given.map(item => item.telegramPostId ? "published" : item.postSource && postValue(item).source))];
  const only = others.length || source === "write" ? undefined : source;
  const outing = (item: SalePlacementDraft) => `${channelName(channels.find(channel => channel.id === item.channelId)?.title) || item.channelId}, ${dayLabel(i18n, item.date, today)} ${item.time}`;
  /** Which placements it is about, when not all of them have the same answer. */
  const which = (label: string, items: SalePlacementDraft[]) => {
    const shown = items.slice(0, items.length > 4 ? 3 : 4), names = shown.map(outing).join("; ");
    return items.length === total ? label : `${label}: ${shown.length < items.length ? t("newSale.andMore", { names, count: items.length - shown.length }) : names}`;
  };
  const postLabel = t(only === "published" ? "newSale.postExisting" : only ? `postChoice.${only}` : "newSale.postReady");
  const posts = [
    { Icon: only === "bot" ? Bot : FileText, count: given.length, text: given.length === total ? postLabel : `${postLabel}: ${t("newSale.ofTotal", { count: given.length, total })}` },
    { Icon: FileClock, count: later.length, text: which(t("postChoice.later"), later) },
    { Icon: Ban, count: none.length, text: which(t("postChoice.none"), none) },
  ].filter(item => item.count);
  const named = (icon: ReactNode, value: ReactNode) => <SummaryValue icon={icon}>{value}</SummaryValue>;
  const clientName = client?.displayName ?? sale.advertiserContact.trim();
  const origin = originIcon(sale.saleOrigin);
  const channelKey = (item: TelegramAdvertiserLink) => item.channelId ?? `${item.advertiserId}:${item.channelName}`;
  const selectedIds = new Set(sale.placements.flatMap(placement => placementLinkId(link, sale.selectedAdvertiserId, placement.key, sale.placements.length) ?? []));
  const matching = clientLinks.filter(item => sale.placements.some(placement => { const post = heldPost(placement); return post && postLeadsTo(post, item.url); }));
  const preferred = matching.filter(item => {
    const same = matching.filter(other => normalizeClientLink(other.url) === normalizeClientLink(item.url));
    return same.some(other => selectedIds.has(other.id)) ? selectedIds.has(item.id)
      : same.some(other => other.advertiserId === sale.selectedAdvertiserId) ? item.advertiserId === sale.selectedAdvertiserId : true;
  });
  const advertised = preferred.filter(item => new Set(preferred.filter(other => normalizeClientLink(other.url) === normalizeClientLink(item.url)).map(channelKey)).size === 1)
    .filter((item, index, all) => all.findIndex(other => (other.channelId ?? `${other.advertiserId}:${other.channelName}`) === (item.channelId ?? `${item.advertiserId}:${item.channelName}`)) === index);
  const advertisedValue = advertised.length ? <div className="grid gap-1.5">{advertised.map(item => <SummaryValue key={item.id} icon={<SummaryAvatar channel name={item.channelName} url={item.channelPhotoUrl} />}>{item.channelName}</SummaryValue>)}</div>
    : i18n.locale === "ru" ? "канал не определён" : "Channel not identified";
  return {
    who: [[t("newSale.type"), named(<SummaryIcon Icon={sale.leads ? UserPlus : Megaphone} />, t(type))],
      [t("newSale.client"), clientName ? named(<SummaryAvatar name={clientName} url={client?.photoUrl} />, clientName)
        : named(<SummaryIcon Icon={UserRound} />, t("newSale.directSale"))],
      ...(sale.leads ? [] : [[t("newSale.originLabel"), named(origin && <SummaryEmoji icon={origin} name="" />, t(`newSale.origin.${sale.saleOrigin}`))] as const]),
      ...(member ? [[t("newSale.seller"), named(member.avatarPresentation ? <SummaryEmoji icon={member.avatarPresentation} name={member.user.name} />
        : <SummaryAvatar name={member.user.name} />, member.user.name)] as const]
        : sellerNote ? [[t("newSale.seller"), named(<SummaryIcon Icon={UserRound} />, sellerNote)] as const] : [])],
    lead: [[t("adSale.pricePerLead"), named(<SummaryIcon Icon={Tag} />, sale.leadPricing.price ? money(Number(sale.leadPricing.price.replace(",", "."))) : "—")],
      [t("adSale.leadCount"), named(<SummaryIcon Icon={Users} />, sale.leadPricing.count || "—")],
      ...(lead.invalid ? [] : [[t("newSale.total"), named(<SummaryIcon Icon={Banknote} />, money(Number(lead.total)))] as const])],
    owner: [[t("newSale.owner"), sale.externalChannelOwner.trim() && named(<SummaryAvatar channel name={sale.externalChannelOwner.trim()} />, sale.externalChannelOwner)]],
    where: [[t("newSale.channelsLabel"), named(network?.iconPresentation ? <SummaryEmoji icon={network.iconPresentation} name={network.name} />
      : <SummaryChannels channels={chosen} />, where)]],
    when: [[t("newSale.outings"), outings.length > 4 ? named(<SummaryIcon Icon={CalendarClock} />, counted(i18n, "placements", sale.placements.length))
      : <div className="grid gap-1.5">{outings.map(item => <SummaryValue key={item} icon={<SummaryIcon Icon={CalendarClock} />}>{item}</SummaryValue>)}</div>]],
    price: sale.financeSkipped ? [[t("newSale.total"), named(<SummaryIcon Icon={Gift} />, t("newSale.free"))]]
      : [[t("newSale.total"), named(<SummaryIcon Icon={Banknote} />, money(sale.paymentAmount))],
        [t("newSale.account"), account ? named(account.iconPresentation ? <SummaryEmoji icon={account.iconPresentation} name={account.name} />
          : <SummaryIcon Icon={Wallet} />, accountDisplayName(account)) : "—"],
        sale.paymentLater ? [t("newSale.payment"), named(<SummaryIcon Icon={Clock} />, t("newSale.later"))] : [t("newSale.paidAt"), named(<SummaryIcon Icon={CalendarCheck} />, `${dayLabel(i18n, sale.paymentDate, today)} ${sale.paymentTime}`)]],
    post: [[t("newSale.post"), <div key="post" className="grid gap-1.5">{posts.map(({ text, Icon }) =>
      <SummaryValue key={text} icon={<SummaryIcon Icon={Icon} />}>{text}</SummaryValue>)}</div>],
      ...(sale.leads ? [[i18n.locale === "ru" ? "Рекламируем" : "Advertises", advertisedValue] as const] : []),
      ...(sale.leads && link && (link.linkId || ownLinks) ? [[t("newSale.link.title"), named(<SummaryIcon Icon={Link2} />,
        [link.linkId ? channelName(link.label) : t("newSale.link.none"), ownLinks ? t("newSale.link.ownCount", { count: ownLinks }) : ""].filter(Boolean).join(" · "))] as const] : [])],
  };
}
