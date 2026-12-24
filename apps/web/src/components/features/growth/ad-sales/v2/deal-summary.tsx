"use client";

import { Banknote, CalendarCheck, CalendarClock, Eye, FileClock, FileText, Forward, Gift, Megaphone, MessageCircle, Smile, Tag, UserPlus, UserRound, Users, Wallet, type LucideIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { workspaceMembersApi } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { memberKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { useDealText } from "../../use-deal-text";
import { hasLinkedPlacementPost, placementFormatLabel } from "../ad-placement-lifecycle";
import { sumAdSalePostMetric } from "../ad-sale-post-metrics";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PaymentDraft } from "../ad-sales-sale-detail-editors";
import { adSaleClientLabel, advertiserAvatarUrl } from "../ad-sales-sales-tab";
import type { DealView } from "./deal-card-window";
import { MoreActions } from "./more-actions";
import { originIcon } from "./new-sale/sale-summary";
import { counted, dayLabel } from "./new-sale/shared";
import { SummaryAvatar, SummaryChannels, SummaryEmoji, SummaryIcon, SummaryValue } from "./new-sale/summary-value";
import { PaymentStatus } from "./payment-status";
import { useMinuteClock, withDraftTime } from "./placement-rows";
import { OverlapWarning } from "./placement-view";
import { placementStage } from "./placement-stage";
import { activePlacements, placementStateText } from "./sales-list-model";
import { useDealMoney } from "./use-deal-money";
import type { DealOverlaps } from "./use-deal-overlaps";

type Row = readonly [caption: string, value: ReactNode];

/** The card of the sale window's review, for a deal that already exists. */
function ReviewCard({ title, action, onOpen, rows }: { title: string; action?: string; onOpen?: () => void; rows: Row[] }) {
  return <section aria-label={title} className="nx-review">
    <header><b>{title}</b>{onOpen && <button type="button" onClick={onOpen} aria-label={`${action}: ${title}`}
      className="min-h-11 min-w-11 shrink-0 text-sm font-[560] text-blue-300">{action}</button>}</header>
    {rows.map(([caption, value]) => <div key={caption}><span>{caption}</span><span>{value}</span></div>)}
  </section>;
}

const withIcon = (Icon: LucideIcon, value: ReactNode, key?: string) => <SummaryValue key={key} icon={<SummaryIcon Icon={Icon} />}>{value}</SummaryValue>;
const lines = (items: ReactNode[]) => <div className="grid gap-1.5">{items}</div>;

/** The first screen of the v2 deal: the same cards as the last step of a new sale, «Edit» opens the step. */
export function DealSummary({ overlaps, onView, ...props }: DealOverviewProps & { overlaps: DealOverlaps; onView: (view: DealView) => void }) {
  const { sale, channels, accounts, drafts, payments, paymentTimezone = "UTC" } = props;
  const i18n = useI18n(), { t } = i18n, ru = i18n.locale === "ru";
  const { t: d } = useDealText();
  const format = useDealMoney();
  const now = useMinuteClock(sale);
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select() });
  // A sale is a list item with richer relations; the list helpers read only the shared fields.
  const listed = sale as unknown as Parameters<typeof adSaleClientLabel>[0];
  const active = activePlacements(listed) as typeof sale.placements;
  const shown = (active.length ? active : sale.placements).map((placement) => withDraftTime(placement, drafts.find((item) => item.id === placement.id)));
  const known = props.selectedClient?.id === props.selectedAdvertiserId ? props.selectedClient : null;
  const client = known?.displayName || props.buyerContact.trim() || adSaleClientLabel(listed);
  const photo = known ? known.photoUrl ?? advertiserAvatarUrl(listed) : null;
  const member = members.data?.find((item) => item.id === props.sellerMemberId);
  const seller = member?.user.name ?? (props.sellerMemberId ? sale.sellerMember?.name ?? sale.assignedMember?.name : undefined);
  const origin = originIcon(props.origin);

  const sold = [...new Set(shown.map((placement) => placement.telegramChannelId))].map((id) => channels.get(id) ?? { id, title: d("dealCard.channelFallback"), photoUrl: null });
  const titles = sold.map((channel) => channel.title);
  const states = shown.map((placement) => d(`dealCard.placements.${placementStage(placement)}`));
  const formatOf = (placement: typeof shown[number]) => {
    const draft = drafts.find((item) => item.id === placement.id);
    const product = draft?.telegramAdProductId && props.productsByChannelId[placement.telegramChannelId]?.find((item) => item.id === draft.telegramAdProductId);
    return product ? adProductLabel(product.name, ru) : placementFormatLabel(placement, d);
  };
  const outings = [...new Set(shown.map((placement) => {
    const day = (at: string | Date) => channelLocalDateKey(at, placement.timezone), at = placement.publishedAt ?? placement.scheduledAt;
    return [`${dayLabel(i18n, day(at), day(new Date(now)))} ${channelLocalTime(at, placement.timezone)}`, formatOf(placement)].filter(Boolean).join(" · ");
  }))];

  const received = Number(sale.totalPaidAmount || 0), outstanding = Number(sale.outstandingAmount || 0);
  const owed = isOwed(props);
  const account = (payment: PaymentDraft) => accounts.find((item) => item.id === payment.accountId);
  const paidAt = (payment: PaymentDraft) => `${dayLabel(i18n, payment.paidDate, channelLocalDateKey(new Date(now), paymentTimezone))} ${payment.paidTime}`;
  const accountPicture = (payment: PaymentDraft) => {
    const item = account(payment);
    return item?.iconPresentation ? <SummaryEmoji icon={item.iconPresentation} name={item.name} /> : <SummaryIcon Icon={Wallet} />;
  };
  const accountName = (payment: PaymentDraft) => { const item = account(payment); return item ? accountDisplayName(item) : "—"; };
  const [only] = payments;
  const value = props.pricingTotal
    ? [{ amount: props.pricingTotal, currency: sale.settlementCurrency }]
    : sale.displayAgreedByCurrency ?? [sale.displayAgreedAmount ?? { amount: sale.totalAgreedAmount ?? "0", currency: sale.settlementCurrency }];
  const free = props.freeDeal || sale.financeSkipped;

  const withPost = shown.filter(hasLinkedPlacementPost);
  const published = sale.placements.some((placement) => placement.telegramPost);
  const metric = (Icon: LucideIcon, key: Parameters<typeof sumAdSalePostMetric>[1]) => withIcon(Icon, sumAdSalePostMetric(sale, key).toLocaleString(i18n.locale));
  const overlapped = sale.placements.find((placement) => overlaps.has(placement.id));
  const edit = d("dealCard.summary.edit");
  return <>
    <div className="mb-3 mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h3 tabIndex={-1} data-initial-focus className="text-2xl font-[640] leading-tight tracking-[-.04em] tabular-nums outline-none">
        {value.some((money) => Number(money.amount) > 0) ? <DisplayMoneyAmounts amounts={value} /> : d("dealCard.noSum")}</h3>
      <PaymentStatus sale={listed} ru={ru} />
    </div>
    {overlapped && <OverlapWarning overlap={overlaps.get(overlapped.id)!} timezone={overlapped.timezone}
      channel={channels.get(overlapped.telegramChannelId)?.title ?? d("dealCard.channelFallback")} onMove={() => { onView("when"); props.onPlacement(overlapped.id); }} />}
    <ReviewCard title={t("newSale.card.who")} action={edit} onOpen={() => onView("who")} rows={[
      [t("newSale.type"), withIcon(props.leadFields ? UserPlus : Megaphone, t(props.leadFields ? "newSale.card.lead" : sale.externalChannelOwner ? "newSale.externalChannels" : "newSale.ownChannels"))],
      [t("newSale.client"), client ? <SummaryValue icon={<SummaryAvatar name={client} url={photo} />}>{client}</SummaryValue> : withIcon(UserRound, t("newSale.directSale"))],
      ...(props.leadFields ? [] : [[t("newSale.originLabel"), <SummaryValue key="origin" icon={origin && <SummaryEmoji icon={origin} name="" />}>{t(`newSale.origin.${props.origin}`)}</SummaryValue>] as const]),
      [t("newSale.seller"), !seller ? withIcon(UserRound, t("newSale.noSeller")) : <SummaryValue key="seller" icon={member?.avatarPresentation
        ? <SummaryEmoji icon={member.avatarPresentation} name={seller} /> : <SummaryAvatar name={seller} />}>{seller}</SummaryValue>],
    ]} />
    {sale.externalChannelOwner && <ReviewCard title={t("newSale.card.owner")} rows={[
      [t("newSale.owner"), <SummaryValue key="owner" icon={<SummaryAvatar channel name={sale.externalChannelOwner} />}>{sale.externalChannelOwner}</SummaryValue>]]} />}
    {shown.length > 0 && <>
      <ReviewCard title={t("newSale.card.where")} action={edit} onOpen={() => onView("where")} rows={[
        [t("newSale.channelsLabel"), <SummaryValue key="channels" icon={<SummaryChannels channels={sold} />}>
          {titles.length > 3 ? t("newSale.andMore", { names: titles.slice(0, 2).join(", "), count: titles.length - 2 }) : titles.join(", ")}</SummaryValue>],
        [d("dealCard.summary.state"), [...new Set(states)].map((state) => states.length === 1 ? state : `${state}: ${states.filter((item) => item === state).length}`).join(", ")],
      ]} />
      <ReviewCard title={t("newSale.card.when")} action={edit} onOpen={() => onView("when")} rows={[
        [t("newSale.outings"), outings.length > 4 ? withIcon(CalendarClock, counted(i18n, "placements", shown.length)) : lines(outings.map((item) => withIcon(CalendarClock, item, item)))],
        ...(active.length === 1 ? [[d("dealCard.summary.now"), placementStateText(shown[0], now, ru)] as const] : []),
      ]} />
    </>}
    <ReviewCard title={t("newSale.card.price")} action={edit} onOpen={() => onView("price")} rows={[
      [t("newSale.total"), withIcon(free ? Gift : Banknote, free ? t("newSale.free") : <DisplayMoneyAmounts amounts={value} />)],
      ...(props.leadFields && Number(sale.leadCount) > 0 ? [
        [t("adSale.pricePerLead"), withIcon(Tag, format(sale.leadUnitPrice, sale.settlementCurrency))] as const,
        [t("adSale.leadCount"), withIcon(Users, String(sale.leadCount))] as const] : []),
      ...(owed && received > 0 ? [[d("dealCard.summary.received"), format(received, sale.settlementCurrency)] as const,
        [d("dealCard.summary.left"), format(outstanding, sale.settlementCurrency)] as const] : []),
      ...(payments.length === 1 ? [
        [t("newSale.account"), <SummaryValue key="account" icon={accountPicture(only)}>{accountName(only)}</SummaryValue>] as const,
        [t("newSale.paidAt"), withIcon(CalendarCheck, paidAt(only))] as const]
        : payments.length ? [[d("dealCard.summary.payments"), lines(payments.map((payment) => <SummaryValue key={payment.id} icon={accountPicture(payment)}>
          {`${format(payment.amount, payment.currency)} · ${paidAt(payment)}`}</SummaryValue>))] as const] : []),
    ]} />
    {shown.length > 0 && <ReviewCard title={t("newSale.card.post")} action={withPost.length ? edit : d("dealCard.summary.add")} onOpen={() => onView("post")} rows={[
      [t("newSale.post"), withIcon(withPost.length ? FileText : FileClock, !withPost.length ? t("newSale.noPost")
        : withPost.length < shown.length ? t("newSale.ofTotal", { count: withPost.length, total: shown.length })
          : shown.length === 1 && shown[0].managedPost?.title || t("newSale.postReady"))]]} />}
    {published && <ReviewCard title={d("dealCard.metrics.title")} rows={[
      [d("dealCard.metrics.views"), metric(Eye, "viewsCount")], [d("dealCard.metrics.reactions"), metric(Smile, "reactionsCount")],
      [d("dealCard.metrics.comments"), metric(MessageCircle, "commentsCount")], [d("dealCard.metrics.forwards"), metric(Forward, "forwardsCount")]]} />}
    <MoreActions overview={props} />
  </>;
}

/** Money the deal still waits for; the server decides when a recorded payment settles it. */
export function isOwed({ sale, freeDeal }: Pick<DealOverviewProps, "sale" | "freeDeal">) {
  return !sale.financeSkipped && !freeDeal && sale.status !== "CANCELLED" && Number(sale.outstandingAmount || 0) > 0;
}
