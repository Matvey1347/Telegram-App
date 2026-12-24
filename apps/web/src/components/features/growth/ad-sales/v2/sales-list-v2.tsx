"use client";

import { useEffect, useState, type ComponentProps } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { Bot, Trash2 } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { NativeMoney } from "@/components/ui/native-money";
import { Pagination } from "@/components/ui/pagination";
import { ConfirmDeleteModal, EmptyState, ErrorState, TableLoadingState } from "@/components/ui/primitives";
import { Button, Card, Input, Row, StatusPill } from "@/components/ui/v2/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { formatDateWithWeekday } from "@/lib/date-format";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useSendPublicationConfirmation } from "../../use-send-publication-confirmation";
import { nativeAdSalePayment } from "../ad-sale-native-payment";
import { AdSaleOriginPreview } from "../ad-sale-origin";
import { AdSalePlacementLifecyclePreview } from "../ad-sale-placement-lifecycle-preview";
import { AdSalePostMetrics } from "../ad-sale-post-metrics";
import { adSaleClientLabel, advertiserAvatarUrl, hasActiveCountdown, paymentLabel, type SalesTab } from "../ad-sales-sales-tab";
import { isUnpaidLeadsDeal } from "../pay-leads-model";

/** Deals of the page grouped by the day of their first publication, newest day first. */
function byDay(sales: TelegramAdSaleListItem[]) {
  const days = new Map<string, TelegramAdSaleListItem[]>();
  for (const sale of sales) {
    const first = [...sale.placements].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
    const key = first ? channelLocalDateKey(first.scheduledAt, first.timezone) : "";
    days.set(key, [...(days.get(key) ?? []), sale]);
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a));
}

function Amount({ sale }: { sale: TelegramAdSaleListItem }) {
  if (sale.financeSkipped) return null;
  if (sale.displayReceived) {
    return sale.displayReceived.map((money) => <span key={money.currency} className="block"><DisplayMoneyAmount money={money} /></span>);
  }
  const received = nativeAdSalePayment(sale);
  return <NativeMoney amount={received.amount} currency={received.currency} displayMode="code" />;
}

function PaymentStatus({ sale }: { sale: TelegramAdSaleListItem }) {
  const i18n = useOptionalI18n();
  if (isUnpaidLeadsDeal(sale)) {
    return <>
      <StatusPill tone="waiting" value={i18n?.t("adSale.notPaid") ?? "Not paid"} />
      {Number(sale.totalPaidAmount || 0) > 0 && <span data-testid="leads-outstanding" className="block text-[13px]">
        <NativeMoney amount={sale.outstandingAmount} currency={sale.settlementCurrency} displayMode="code" />
      </span>}
    </>;
  }
  if (sale.financeSkipped) return <StatusPill value={sale.dealKind === "LEADS" ? "—" : "Free"} />;
  const label = paymentLabel(sale);
  return <StatusPill tone={label === "Money received" ? "paid" : "waiting"} value={label} />;
}

export function SalesListV2(props: ComponentProps<typeof SalesTab>) {
  const i18n = useOptionalI18n();
  const [deleteSale, setDeleteSale] = useState<TelegramAdSaleListItem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const botConfirmation = useSendPublicationConfirmation(telegramAdSalesApi.sendToBot);
  useEffect(() => {
    if (!hasActiveCountdown(props.sales)) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      // The last countdown has run out: this tick drew its end, no more are needed.
      if (!hasActiveCountdown(props.sales)) window.clearInterval(timer);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [props.sales]);
  const channelsById = new Map(props.channels.map((channel) => [channel.id, channel]));
  return (
    <div className="space-y-4">
      {!props.embedded && <div className="flex flex-wrap items-center gap-2">
        <Input value={props.search} onChange={(event) => props.onSearchChange(event.target.value)}
          placeholder="Search client" aria-label="Search deals" className="min-w-0 flex-1" />
        {props.onPayLeads && <Button variant="secondary" onClick={props.onPayLeads}>{i18n?.t("adSale.payLeads") ?? "Leads paid"}</Button>}
      </div>}
      {props.loading && <TableLoadingState columns={3} rows={props.sales.length || props.pageSize} />}
      {props.error ? <ErrorState text="Could not load ad sales." /> : null}
      {!props.loading && !props.error && !props.sales.length && <EmptyState text="No deals found." />}
      {!props.loading && !props.error && byDay(props.sales).map(([day, sales]) => (
        <section key={day}>
          <h3 className="mb-2 text-[15px] font-[640] text-neutral-500">
            {day ? formatDateWithWeekday(`${day}T12:00:00Z`, undefined, "UTC") : "No publication date"}
          </h3>
          <Card className="!py-0">
            {sales.map((sale) => {
              const name = adSaleClientLabel(sale);
              const seller = sale.sellerMember ?? sale.assignedMember;
              const avatar = sale.advertiserSummary?.avatarPresentation;
              return (
                <div key={sale.id} data-unpaid-leads={isUnpaidLeadsDeal(sale) || undefined}
                  className="flex items-center gap-1 border-b border-neutral-800 last:border-0">
                  <div className="min-w-0 flex-1 cursor-pointer" onClick={() => props.onOpenSale(sale.id)}>
                    <Row
                      avatar={avatar
                        ? <IconAvatar icon={avatar} label={name} size="sm" />
                        : <TelegramEntityAvatar imageUrl={advertiserAvatarUrl(sale)} kind="person" alt={name} size="sm" />}
                      title={<button type="button" className="min-h-11 text-left" aria-label={`Open deal ${name}`}>{name}</button>}
                      caption={<div className="space-y-1">
                        {sale.externalChannelOwner && <p>External channels · {sale.externalChannelOwner}</p>}
                        {sale.placements.length > 0 && <AdSalePlacementLifecyclePreview placements={sale.placements} channelsById={channelsById} now={now} />}
                        <div>{sale.dealKind === "LEADS" ? i18n?.t("adSale.leads") ?? "Leads" : <AdSaleOriginPreview origin={sale.origin} />}</div>
                        <p>{seller?.name ?? "Unassigned"}</p>
                        <AdSalePostMetrics sale={sale} />
                      </div>}
                      amount={<Amount sale={sale} />}
                      status={<PaymentStatus sale={sale} />}
                    />
                  </div>
                  {!props.embedded && <CardActionsMenu label={`Actions for ${name}`} onEdit={() => props.onOpenSale(sale.id)}
                    editLabel="Edit deal">
                    <CardMenuAction label="Send confirmation to bot" icon={<Bot size={16} />}
                      disabled={botConfirmation.isPending} onClick={() => botConfirmation.mutate(sale.id)} />
                    <CardMenuAction label="Delete deal" icon={<Trash2 size={16} />} danger onClick={() => setDeleteSale(sale)} />
                  </CardActionsMenu>}
                </div>
              );
            })}
          </Card>
        </section>
      ))}
      {props.pagination && <Pagination {...props.pagination} onPageChange={props.onPageChange}
        onPageSizeChange={props.onPageSizeChange} loading={props.loading} />}
      <ConfirmDeleteModal
        open={Boolean(deleteSale)}
        onClose={() => setDeleteSale(null)}
        entityName={deleteSale ? adSaleClientLabel(deleteSale) : "deal"}
        description="The deal, its placements, finance transactions, and linked posts will be deleted from the system. Published posts will also be deleted from Telegram."
        onConfirm={async () => {
          if (!deleteSale) return;
          await props.onDeleteSale(deleteSale);
          setDeleteSale(null);
        }}
      />
    </div>
  );
}
