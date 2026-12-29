"use client";

import { useEffect, useState, type ComponentProps } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { Bot, Trash2 } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { NativeMoney } from "@/components/ui/native-money";
import { Pagination } from "@/components/ui/pagination";
import { ConfirmDeleteModal, EmptyState, ErrorState, TableLoadingState } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { Button, Card, Input, Row } from "@/components/ui/v2/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useSendPublicationConfirmation } from "../../use-send-publication-confirmation";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";
import { adSaleClientLabel, advertiserAvatarUrl, type SalesTab } from "../ad-sales-sales-tab";
import { isUnpaidLeadsDeal, plannedLeadsAmount } from "../pay-leads-model";
import { PaymentStatus } from "./payment-status";
import { activePlacements, groupDeals, hasRunningSpan, placementStateText, shownPlacement, type DealGroup } from "./sales-list-model";
import { channelName } from "@/lib/channel-name";
import { useUiText } from "@/i18n/ui-text";
import { useDealText } from "../../use-deal-text";

/** The deal's sum, as the prototype shows it; what has arrived is on the deal card. */
function Amount({ sale }: { sale: TelegramAdSaleListItem }) {
  const { t: dealText } = useDealText();
  const planned = plannedLeadsAmount(sale);
  if (planned) return <span>{dealText("dealCard.estimate")}: <NativeMoney amount={planned} currency={sale.settlementCurrency} displayMode="code" /></span>;
  if (sale.dealKind === "LEADS" && sale.leadCount == null && !Number(sale.totalAgreedAmount) && !Number(sale.totalPaidAmount))
    return <span>{dealText("dealCard.noSum")}</span>;
  if (sale.financeSkipped) return null;
  const agreed = sale.displayAgreedByCurrency ?? (sale.displayAgreedAmount ? [sale.displayAgreedAmount] : null);
  if (agreed) return agreed.map((money) => <span key={money.currency} className="block"><DisplayMoneyAmount money={money} /></span>);
  return <NativeMoney amount={sale.totalAgreedAmount ?? "0"} currency={sale.settlementCurrency} displayMode="code" />;
}

/** The prototype's one line: when, what is missing, where, how many runs, the single run's state. */
function DealFacts({ sale, group, channelTitles, now, ru }: {
  sale: TelegramAdSaleListItem; group: DealGroup; channelTitles: Map<string, string>; now: number; ru: boolean;
}) {
  const tx = useUiText();
  const active = activePlacements(sale);
  const first = shownPlacement(sale, group, now);
  const at = (options: Intl.DateTimeFormatOptions) => first
    && new Intl.DateTimeFormat(ru ? "ru" : "en-GB", { ...options, timeZone: first.timezone }).format(new Date(first.scheduledAt));
  const time = at({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date = at({ day: "numeric", month: "short" });
  const missing = active.filter((placement) => !hasLinkedPlacementPost(placement)).length;
  const names = [...new Set(active.map((placement) => channelTitles.get(placement.telegramChannelId) ?? (ru ? "Неизвестный канал" : tx("Unknown channel"))))];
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
  const tx = useUiText();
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
  const channelTitles = new Map(props.channels.map((channel) => [channel.id, channelName(channel.title)]));
  const headings = { today: ru ? "Сегодня" : "Today", upcoming: ru ? "Впереди" : "Upcoming", past: ru ? "Прошли" : "Past" };
  return (
    // The prototype's column: on a wide screen the rows do not run to its edge.
    <div className="max-w-[1020px] space-y-4">
      {!props.embedded && <div className="flex flex-wrap items-center justify-end gap-2">
        <Input value={props.search} onChange={(event) => props.onSearchChange(event.target.value)}
          placeholder={ru ? "Поиск по имени клиента" : "Search client"} aria-label={ru ? "Поиск сделок" : "Search deals"} className="min-w-0 flex-1" />
        {props.onPayLeads && <Button variant="secondary" onClick={props.onPayLeads}>{i18n?.t("adSale.payLeads") ?? tx("Leads paid")}</Button>}
      </div>}
      {props.loading && <TableLoadingState columns={3} rows={props.sales.length || props.pageSize} />}
      {props.error ? <ErrorState text={ru ? "Не удалось загрузить сделки." : "Could not load ad sales."} /> : null}
      {!props.loading && !props.error && !props.sales.length && <EmptyState text={ru ? "Сделок нет." : "No deals found."} />}
      {!props.loading && !props.error && groupDeals(props.sales, now).map(([group, sales]) => (
        <section key={group}>
          <h3 className="mb-2 text-[15px] font-[640] text-neutral-500">{headings[group]}</h3>
          <Card className="!py-0">
            {sales.map((sale) => {
              const name = adSaleClientLabel(sale, tx);
              const avatar = sale.advertiserSummary?.avatarPresentation;
              const can = props.saleAccess?.(sale);
              return (
                <div key={sale.id} data-unpaid-leads={isUnpaidLeadsDeal(sale) || undefined}
                  className="flex items-center gap-1 border-b border-neutral-800 last:border-0">
                  <div className="min-w-0 flex-1 cursor-pointer" onClick={() => props.onOpenSale(sale.id)}>
                    <Row
                      avatar={avatar
                        ? <IconAvatar icon={avatar} label={name} size="sm" />
                        : <StepAvatar name={name} url={advertiserAvatarUrl(sale)} />}
                      title={<button type="button" className="min-h-11 text-left" aria-label={`${ru ? "Открыть сделку" : "Open deal"} ${name}`}>{name}</button>}
                      caption={<DealFacts sale={sale} group={group} channelTitles={channelTitles} now={now} ru={ru} />}
                      amount={<Amount sale={sale} />}
                      status={<PaymentStatus sale={sale} ru={ru} />}
                    />
                  </div>
                  {!props.embedded && (can?.edit || can?.remove) && <CardActionsMenu label={`${ru ? "Действия:" : "Actions for"} ${name}`} onEdit={can.edit ? () => props.onOpenSale(sale.id) : undefined}
                    editLabel={ru ? "Изменить сделку" : "Edit deal"}>
                    {can.edit && <CardMenuAction label={ru ? "Отправить подтверждение в бот" : "Send confirmation to bot"} icon={<Bot size={16} />}
                      disabled={botConfirmation.isPending} onClick={() => botConfirmation.mutate(sale.id)} />}
                    {can.remove && <CardMenuAction label={ru ? "Удалить сделку" : "Delete deal"} icon={<Trash2 size={16} />} danger onClick={() => setDeleteSale(sale)} />}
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
        entityName={deleteSale ? adSaleClientLabel(deleteSale, tx) : "deal"}
        description={ru
          ? "Сделка, её размещения, операции в «Деньгах» и связанные посты удалятся из системы. Вышедшие посты удалятся и из Telegram."
          : "The deal, its placements, finance transactions, and linked posts will be deleted from the system. Published posts will also be deleted from Telegram."}
        onConfirm={async () => {
          if (!deleteSale) return;
          await props.onDeleteSale(deleteSale);
          setDeleteSale(null);
        }}
      />
    </div>
  );
}
