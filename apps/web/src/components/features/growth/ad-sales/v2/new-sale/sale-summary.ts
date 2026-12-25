import { ownLinkCount } from "../../ad-sale-client-link";
import type { TelegramAdvertiser } from "@telegram-system/shared";
import type { Account, TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { formatCompactMoney } from "@/lib/features/finance/money";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import type { useI18n } from "@/providers/i18n-provider";
import { payLeadsSummary } from "../../pay-leads-model";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import type { PostChoice } from "./post-step";
import type { SaleStepId } from "./sale-problems";
import { counted, dayLabel, type NewSale } from "./shared";

type Rows = readonly (readonly [label: string, value: string])[];

/** What the review shows for each question: exactly the values that will be sent. */
export function saleSummary({ sale, i18n, accounts, channels, networks, timezone, choice, member, initialAdvertiser }: {
  sale: NewSale; i18n: ReturnType<typeof useI18n>; accounts: Account[]; channels: TelegramChannel[]; networks: TelegramChannelNetwork[];
  timezone: string; choice: PostChoice; member?: string; initialAdvertiser?: TelegramAdvertiser | null;
}): Record<SaleStepId, Rows> {
  const { t } = i18n, today = channelLocalDateKey(new Date(), timezone);
  const money = (value: number) => formatCompactMoney(value, sale.paymentCurrency);
  const client = [sale.selectedAdvertiser, initialAdvertiser].find(item => item && item.id === sale.selectedAdvertiserId);
  const type = sale.leads ? "adSale.leads" : sale.externalSale ? "newSale.externalChannels" : "newSale.ownChannels";
  const titles = channels.filter(channel => sale.effectiveChannelIds.includes(channel.id)).map(channel => channel.title);
  // The system "All" network is not a name the user gave, and one channel is always called by its own.
  const network = networks.find(item => item.systemKey !== "ALL" && titles.length > 1 && item.channels.length === titles.length &&
    item.channels.every(channel => sale.effectiveChannelIds.includes(channel.id)));
  const where = titles.length > 3 && titles.length === channels.length ? t("newSale.allChannels", { count: titles.length })
    : network ? `${network.name}: ${counted(i18n, "channels", titles.length)}`
      : titles.length > 3 ? t("newSale.andMore", { names: titles.slice(0, 2).join(", "), count: titles.length - 2 }) : titles.join(", ");
  const outings = [...new Set(sale.placements.map(item => [
    `${dayLabel(i18n, item.date, today)} ${item.time}`,
    adProductLabel(sale.productsByChannelId[item.channelId]?.find(product => product.id === item.productId)?.name ?? "", i18n.locale === "ru"),
  ].filter(Boolean).join(" · ")))];
  const lead = payLeadsSummary(sale.leadPricing.price, { lead: sale.leadPricing.count });
  const link = sale.clientLink && sale.clientLink.advertiserId === sale.selectedAdvertiserId ? sale.clientLink : null;
  const ownLinks = link ? ownLinkCount(link, sale.placements.map(item => item.key)) : 0;
  const account = accounts.find(item => item.id === sale.accountId);
  const ready = sale.placements.filter(item => item.telegramPostId || hasPlacementPostContent(item.managedPostDraft)).length;
  const posts = choice === "later" || !ready ? t("newSale.postLater")
    : ready < sale.placements.length ? t("newSale.ofTotal", { count: ready, total: sale.placements.length })
      : t(sale.placements.some(item => item.telegramPostId) ? "newSale.postExisting" : choice === "bot" ? "newSale.postBot" : "newSale.postReady");
  return {
    who: [[t("newSale.type"), t(type)], [t("newSale.client"), client?.displayName ?? (sale.advertiserContact.trim() || t("newSale.directSale"))],
      ...(sale.leads ? [] : [[t("newSale.originLabel"), t(`newSale.origin.${sale.saleOrigin}`)] as const]),
      ...(member ? [[t("newSale.seller"), member] as const] : [])],
    lead: [[t("adSale.pricePerLead"), sale.leadPricing.price ? money(Number(sale.leadPricing.price.replace(",", "."))) : "—"],
      [t("adSale.leadCount"), sale.leadPricing.count || "—"], ...(lead.invalid ? [] : [[t("newSale.total"), money(Number(lead.total))] as const]),
      ...(link && (link.linkId || ownLinks) ? [[t("newSale.link.title"), [link.label || t("newSale.link.none"), ownLinks ? t("newSale.link.ownCount", { count: ownLinks }) : ""].filter(Boolean).join(" · ")] as const] : [])],
    owner: [[t("newSale.owner"), sale.externalChannelOwner]],
    where: [[t("newSale.channelsLabel"), where]],
    when: [[t("newSale.outings"), outings.length > 4 ? counted(i18n, "placements", sale.placements.length) : outings.join(", ")]],
    price: sale.financeSkipped ? [[t("newSale.total"), t("newSale.free")]] : [[t("newSale.total"), money(sale.paymentAmount)],
      [t("newSale.account"), account ? accountDisplayName(account) : "—"], [t("newSale.paidAt"), `${dayLabel(i18n, sale.paymentDate, today)} ${sale.paymentTime}`]],
    post: [[t("newSale.post"), posts]],
  };
}
