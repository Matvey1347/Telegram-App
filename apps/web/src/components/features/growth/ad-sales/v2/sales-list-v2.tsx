"use client";

import { useEffect, useState, type ComponentProps } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { Bot, Plus, Trash2 } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { NativeMoney } from "@/components/ui/native-money";
import { Pagination } from "@/components/ui/pagination";
import { ConfirmDeleteModal, EmptyState, ErrorState, TableLoadingState } from "@/components/ui/primitives";
import { Button, Card, Input, Row, StatusPill } from "@/components/ui/v2/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useSendPublicationConfirmation } from "../../use-send-publication-confirmation";
import { nativeAdSalePayment } from "../ad-sale-native-payment";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";
import { adSaleClientLabel, advertiserAvatarUrl, paymentLabel, type SalesTab } from "../ad-sales-sales-tab";
import { isUnpaidLeadsDeal } from "../pay-leads-model";
import { activePlacements, groupDeals, hasRunningSpan, placementStateText, shownPlacement, type DealGroup } from "./sales-list-model";

/** The deal's sum, as the prototype shows it; what has arrived is on the deal card. */
function Amount({ sale }: { sale: TelegramAdSaleListItem }) {
  if (sale.financeSkipped) return null;
  const agreed = sale.displayAgreedByCurrency ?? (sale.displayAgreedAmount ? [sale.displayAgreedAmount] : null);
  if (agreed) return agreed.map((money) => <span key={money.currency} className="block"><DisplayMoneyAmount money={money} /></span>);
  return <NativeMoney amount={sale.totalAgreedAmount ?? "0"} currency={sale.settlementCurrency} displayMode="code" />;
}

const PAYMENT_RU: Record<string, string> = {
  Free: "бесплатно", "Not paid": "не оплачено", "Partially received": "получено частично", "Money received": "получено",
};

function PaymentStatus({ sale, ru }: { sale: TelegramAdSaleListItem; ru: boolean }) {
  if (sale.status === "CANCELLED") return <StatusPill value={ru ? "отменена" : "Cancelled"} />;
  if (isUnpaidLeadsDeal(sale)) {
    return <>
      <StatusPill tone="waiting" value={ru ? "заявки не оплачены" : "Not paid"} />
      {Number(sale.totalPaidAmount || 0) > 0 && <span data-testid="leads-outstanding" className="block text-[13px]">
        <NativeMoney amount={sale.outstandingAmount} currency={sale.settlementCurrency} displayMode="code" />
      </span>}
    </>;
  }
  if (sale.financeSkipped && sale.dealKind === "LEADS") return <StatusPill value="—" />;
  const label = paymentLabel(sale);
  const shown = label === "Money received" ? "Received" : label;
  return <StatusPill tone={label === "Money received" || label === "Free" ? "paid" : "waiting"} value={ru ? PAYMENT_RU[label] : shown} />;
}

/** The prototype's one line: when, what is missing, where, how many runs, the single run's state. */
function DealFacts({ sale, group, channelTitles, now, ru }: {
  sale: TelegramAdSaleListItem; group: DealGroup; channelTitles: Map<string, string>; now: number; ru: boolean;
}) {
  const active = activePlacements(sale);
  const first = shownPlacement(sale, group, now);
  const at = (options: Intl.DateTimeFormatOptions) => first
    && new Intl.DateTimeFormat(ru ? "ru" : "en-GB", { ...options, timeZone: first.timezone }).format(new Date(first.scheduledAt));
  const time = at({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date = at({ day: "numeric", month: "short" });
  const missing = active.filter((placement) => !hasLinkedPlacementPost(placement)).length;
  const names = [...new Set(active.map((placement) => channelTitles.get(placement.telegramChannelId) ?? (ru ? "Неизвестный канал" : "Unknown channel")))];
  const facts = [
    group === "today" ? time : [date, group === "upcoming" ? time : ""].filter(Boolean).join(" "),
    missing ? (active.length > 1 ? `${missing} ${ru ? "без поста" : "without a post"}` : ru ? "нет поста" : "no post") : "",
    sale.externalChannelOwner ? `${ru ? "чужой канал" : "external channel"} ${sale.externalChannelOwner}`
      : names.join(", ") || (ru ? "размещений нет" : "no placements"),
    active.length > 1 ? `${ru ? "выходов:" : ""} ${active.length}${ru ? "" : " runs"}`.trim() : "",
    active.length === 1 ? placementStateText(active[0], now, ru) : "",
  ].filter(Boolean);
  return <p data-testid={`deal-facts-${sale.id}`}>{facts.join(" · ")}</p>;
}

export function SalesListV2(props: ComponentProps<typeof SalesTab>) {
  const i18n = useOptionalI18n();
  const [deleteSale, setDeleteSale] = useState<TelegramAdSaleListItem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const botConfirmation = useSendPublicationConfirmation(telegramAdSalesApi.sendToBot);
  useEffect(() => {
    if (!hasRunningSpan(props.sales, Date.now())) return;
    // The line shows whole minutes, so half a minute is enough.
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (!hasRunningSpan(props.sales, Date.now())) window.clearInterval(timer);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [props.sales]);
  const ru = i18n?.locale === "ru";
  const channelTitles = new Map(props.channels.map((channel) => [channel.id, channel.title]));
  const headings = { today: ru ? "Сегодня" : "Today", upcoming: ru ? "Впереди" : "Upcoming", past: ru ? "Прошли" : "Past" };
  return (
    <div className="space-y-4">
      {props.onCreateSale && <Button className="w-full" onClick={props.onCreateSale}>
        <Plus size={20} aria-hidden="true" />{ru ? "Продал рекламу" : "Sold an ad"}
      </Button>}
      {!props.embedded && <div className="flex flex-wrap items-center gap-2">
        <Input value={props.search} onChange={(event) => props.onSearchChange(event.target.value)}
          placeholder="Search client" aria-label="Search deals" className="min-w-0 flex-1" />
        {props.onPayLeads && <Button variant="secondary" onClick={props.onPayLeads}>{i18n?.t("adSale.payLeads") ?? "Leads paid"}</Button>}
      </div>}
      {props.loading && <TableLoadingState columns={3} rows={props.sales.length || props.pageSize} />}
      {props.error ? <ErrorState text="Could not load ad sales." /> : null}
      {!props.loading && !props.error && !props.sales.length && <EmptyState text="No deals found." />}
      {!props.loading && !props.error && groupDeals(props.sales, now).map(([group, sales]) => (
        <section key={group}>
          <h3 className="mb-2 text-[15px] font-[640] text-neutral-500">{headings[group]}</h3>
          <Card className="!py-0">
            {sales.map((sale) => {
              const name = adSaleClientLabel(sale);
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
                      caption={<DealFacts sale={sale} group={group} channelTitles={channelTitles} now={now} ru={ru} />}
                      amount={<Amount sale={sale} />}
                      status={<PaymentStatus sale={sale} ru={ru} />}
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
