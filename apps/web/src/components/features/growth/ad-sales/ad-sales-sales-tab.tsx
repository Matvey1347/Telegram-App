"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";
import { useEffect, useRef, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { Bot, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { AdSaleOriginPreview } from "./ad-sale-origin";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { NativeMoney } from "@/components/ui/native-money";
import { Pagination } from "@/components/ui/pagination";
import {
  EmptyState,
  ErrorState,
  Button,
  ConfirmDeleteModal,
  Input,
  Table,
  TableLoadingState,
} from "@/components/ui/primitives";
import {
  currenciesApi,
  telegramAdSalesApi,
  type TelegramChannel,
} from "@/lib/api";
import { nativeAdSalePayment } from "./ad-sale-native-payment";
import { AdSalePostMetrics } from "./ad-sale-post-metrics";
import { AdSalePlacementLifecyclePreview } from "./ad-sale-placement-lifecycle-preview";
import { hasLinkedPlacementPost } from "./ad-placement-lifecycle";
import { isUnpaidLeadsDeal } from "./pay-leads-model";
import { useSendPublicationConfirmation } from "../use-send-publication-confirmation";
import { useUiText, type UiText } from "@/i18n/ui-text";
import { DIRECT_SALE_NAME } from "./ad-sale-client-name";
import type { DealAccess } from "./v2/use-deal-access";

const panelClass = "rounded-[18px] border border-neutral-800 bg-[#111111]";

/** `tx` names a sale without a client in the interface language; without it the stored name is returned. */
export function adSaleClientLabel(sale: TelegramAdSaleListItem, tx: UiText = (text) => text) {
  const label =
    sale.advertiserSummary?.displayName ||
    sale.advertiserSummary?.telegramUsername ||
    sale.advertiserTelegramSnapshot ||
    sale.advertiserTelegram ||
    sale.advertiserNameSnapshot ||
    sale.advertiserName ||
    sale.advertiserContact ||
    "Client";
  if (!sale.advertiserId && (label === DIRECT_SALE_NAME || label === "Client")) return tx(label);
  return label.trim().replace(/^@+/, "");
}

function adSaleClientTelegramUsername(sale: TelegramAdSaleListItem) {
  const username =
    sale.advertiserSummary?.telegramUsername ||
    sale.advertiserTelegramSnapshot ||
    sale.advertiserTelegram;
  return username?.trim().replace(/^@+/, "") || null;
}

export function advertiserAvatarUrl(sale: TelegramAdSaleListItem) {
  const photoUrl = sale.advertiserSummary?.photoUrl;
  if (photoUrl) return photoUrl;
  const username = adSaleClientTelegramUsername(sale);
  return username ? `https://t.me/i/userpic/320/${username}.jpg` : null;
}

export function paymentLabel(sale: TelegramAdSaleListItem) {
  if (sale.financeSkipped) return "Free";
  const received = Number(sale.totalPaidAmount || 0);
  const outstanding = Number(sale.outstandingAmount || 0);
  if (received <= 0) return "Not paid";
  if (outstanding > 0) return "Partially received";
  return "Money received";
}

export function SalesTab(props: {
  sales: TelegramAdSaleListItem[];
  channels: TelegramChannel[];
  loading: boolean;
  error: unknown;
  page: number;
  pageSize: number;
  pagination?: {
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    page: number;
    pageSize: number;
  };
  onPageChange: (value: number) => void;
  onPageSizeChange: (value: number) => void;
  search: string;
  onSearchChange: (value: string) => void;
  settings: Awaited<ReturnType<typeof currenciesApi.getSettings>> | undefined;
  rates: Awaited<ReturnType<typeof currenciesApi.listLatestRates>> | undefined;
  onOpenSale: (saleId: string) => void;
  onDeleteSale: (sale: TelegramAdSaleListItem) => Promise<void>;
  /** What this member may do with a listed deal; without it the list only opens deals. */
  saleAccess?: (sale: TelegramAdSaleListItem) => DealAccess;
  onPayLeads?: () => void;
  /** The v2 list opens the new-sale flow from itself; the classic page has it in the header. */
  onCreateSale?: () => void;
  embedded?: boolean;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const leadsLabel = i18n?.t("adSale.leads") ?? "Leads";
  const [menuSaleId, setMenuSaleId] = useState<string | null>(null);
  const [deleteSale, setDeleteSale] = useState<TelegramAdSaleListItem | null>(
    null,
  );
  const botConfirmation = useSendPublicationConfirmation(telegramAdSalesApi.sendToBot);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuSaleId) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuSaleId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuSaleId(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuSaleId]);
  const channelsById = new Map(
    props.channels.map((channel) => [channel.id, channel]),
  );
  return (
    <div className="space-y-4">
      {!props.embedded ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">{tx("All deals")}</h2>
            <p className="text-sm text-neutral-500">
              {tx("Complete sales history, independent of the slot calendar period.")}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {props.onPayLeads ? (
              <Button type="button" onClick={props.onPayLeads}>
                {i18n?.t("adSale.payLeads") ?? tx("Leads paid")}
              </Button>
            ) : null}
            <Input
              value={props.search}
              onChange={(event) => props.onSearchChange(event.target.value)}
              placeholder={tx("Search client")}
              aria-label={tx("Search deals")}
              className="w-full sm:w-72"
            />
          </div>
        </div>
      ) : null}

      {props.loading ? (
        <TableLoadingState
          columns={props.embedded ? 4 : 5}
          rows={props.sales.length || props.pageSize}
        />
      ) : null}
      {props.error ? <ErrorState text={tx("Could not load ad sales.")} /> : null}
      {!props.loading && !props.error ? (
        <div className={`${panelClass} overflow-hidden`}>
          <Table tableClassName="min-w-[900px] w-full text-left text-sm">
              <thead className="border-b border-neutral-800 bg-neutral-950/60 text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-3">{tx("Client")}</th>
                  <th className="px-4 py-3">{tx("Sale details")}</th>
                  <th className="px-4 py-3">{tx("Placement")}</th>
                  <th className="w-48 px-4 py-3 text-right">{tx("Received")}</th>
                  {!props.embedded ? (
                    <th className="w-12 px-2 py-3">
                      <span className="sr-only">{tx("Actions")}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800">
                {props.sales.map((sale) => {
                  const receivedPayment = nativeAdSalePayment(sale);
                  const can = props.saleAccess?.(sale);
                  const clientTelegramUsername =
                    adSaleClientTelegramUsername(sale);
                  const linkedPosts = sale.placements.filter(
                    hasLinkedPlacementPost,
                  ).length;
                  const publicationEnabled = sale.placements.some(
                    (placement) =>
                      hasLinkedPlacementPost(placement) ||
                      Boolean(placement.scheduledManagedAt),
                  );
                  const soldBy = sale.sellerMember ?? sale.assignedMember;
                  const hasMultiplePlacementOutputs =
                    new Set(
                      sale.placements.map((item) => item.telegramChannelId),
                    ).size > 1;
                  return (
                    <tr
                      key={sale.id}
                      data-unpaid-leads={isUnpaidLeadsDeal(sale) || undefined}
                      className={`cursor-pointer transition hover:bg-neutral-900/70 ${hasMultiplePlacementOutputs ? "[&>td]:align-top" : ""} ${isUnpaidLeadsDeal(sale) ? "bg-amber-950/25 [&>td:first-child]:border-l-2 [&>td:first-child]:border-amber-500" : ""}`}
                      onClick={() => props.onOpenSale(sale.id)}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {sale.advertiserSummary?.avatarPresentation ? (
                            <IconAvatar
                              icon={sale.advertiserSummary.avatarPresentation}
                              label={adSaleClientLabel(sale, tx)}
                              size="sm"
                            />
                          ) : (
                            <TelegramEntityAvatar
                              imageUrl={advertiserAvatarUrl(sale)}
                              kind="person"
                              alt={adSaleClientLabel(sale, tx)}
                              size="sm"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-medium text-white">
                              {adSaleClientLabel(sale, tx)}
                            </p>
                            {sale.externalChannelOwner && (
                              <p className="mt-1 text-xs text-neutral-400">{tx("External channels ·")}{" "}{sale.externalChannelOwner}</p>
                            )}
                            {publicationEnabled ? (
                              <p className="mt-1 text-xs text-neutral-500">
                                {linkedPosts}/{sale.placements.length}{" "}{tx("posts linked")}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-2">
                          {sale.dealKind === "LEADS" ? leadsLabel : <AdSaleOriginPreview origin={sale.origin} />}
                          {soldBy ? (
                            <div className="flex items-center gap-2">
                              <IconAvatar
                                icon={soldBy.avatarPresentation}
                                label={soldBy.name}
                                size="xs"
                              />
                              <span className="max-w-40 truncate text-xs text-neutral-300">
                                {soldBy.name}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-neutral-500">
                              {tx("Unassigned")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-neutral-300">
                        {sale.placements.length ? (
                          <AdSalePlacementLifecyclePreview
                            placements={sale.placements}
                            channelsById={channelsById}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isUnpaidLeadsDeal(sale) && !(Number(sale.totalPaidAmount || 0) > 0) ? (
                          <span className="text-sm font-semibold text-amber-300">
                            {i18n?.t("adSale.notPaid") ?? tx("Not paid")}
                          </span>
                        ) : sale.financeSkipped ? (
                          <span className="text-sm font-semibold text-emerald-300">
                            {sale.dealKind === "LEADS" ? "—" : tx("Free")}
                          </span>
                        ) : sale.displayReceived ? (
                          sale.displayReceived.map((money) => (
                            <span key={money.currency} className="block whitespace-nowrap font-semibold text-white">
                              <DisplayMoneyAmount money={money} />
                            </span>
                          ))
                        ) : (
                          <NativeMoney
                            amount={receivedPayment.amount}
                            currency={receivedPayment.currency}
                            displayMode="code"
                            className="whitespace-nowrap font-semibold text-white"
                          />
                        )}
                        {isUnpaidLeadsDeal(sale) && Number(sale.totalPaidAmount || 0) > 0 ? (
                          <p data-testid="leads-outstanding" className="mt-1 text-xs font-semibold text-amber-300">
                            {i18n?.t("adSale.notPaid") ?? tx("Not paid")}{" "}
                            <NativeMoney
                              amount={sale.outstandingAmount}
                              currency={sale.settlementCurrency}
                              displayMode="code"
                              className="whitespace-nowrap"
                            />
                          </p>
                        ) : !sale.financeSkipped && !isUnpaidLeadsDeal(sale) ? (
                          <p
                            className={`mt-1 text-xs ${
                              Number(sale.totalPaidAmount || 0) > 0
                                ? "text-emerald-400"
                                : "text-amber-400"
                            }`}
                          >
                            {tx(paymentLabel(sale))}
                          </p>
                        ) : null}
                        <AdSalePostMetrics
                          sale={sale}
                          className="mt-2 justify-end"
                        />
                      </td>
                      {!props.embedded ? (
                        <td
                          className="relative px-2 py-3 text-right"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {can?.edit || can?.remove ? <button
                            type="button"
                            aria-label={tx("Actions for {name}", { name: adSaleClientLabel(sale, tx) })}
                            className="rounded-md p-2 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                            onClick={() =>
                              setMenuSaleId((current) =>
                                current === sale.id ? null : sale.id,
                              )
                            }
                          >
                            <MoreVertical size={20} />
                          </button> : null}
                          {menuSaleId === sale.id && can ? (
                            <div
                              ref={menuRef}
                              role="menu"
                              className="absolute bottom-2 right-11 z-30 w-44 rounded-lg border border-neutral-700 bg-neutral-950 p-1 text-left shadow-xl"
                            >
                              {can.edit ? <>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
                                  onClick={() => {
                                    setMenuSaleId(null);
                                    props.onOpenSale(sale.id);
                                  }}
                                >
                                  <Pencil size={16} />{" "}{tx("Edit deal")}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
                                  disabled={botConfirmation.isPending}
                                  onClick={() => {
                                    setMenuSaleId(null);
                                    botConfirmation.mutate(sale.id);
                                  }}
                                >
                                  <Bot size={16} />{" "}{tx("Send confirmation to bot")}
                                </button>
                              </> : null}
                              {can.remove ? <button
                                type="button"
                                role="menuitem"
                                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-rose-300 hover:bg-rose-950/50"
                                onClick={() => {
                                  setMenuSaleId(null);
                                  setDeleteSale(sale);
                                }}
                              >
                                <Trash2 size={16} />{" "}{tx("Delete deal")}
                              </button> : null}
                            </div>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
          </Table>
          {!props.sales.length ? (
            <div className="p-5">
              <EmptyState text={tx("No deals found.")} />
            </div>
          ) : null}
        </div>
      ) : null}

      {props.pagination ? (
        <Pagination
          page={props.pagination.page}
          pageSize={props.pagination.pageSize}
          totalItems={props.pagination.totalItems}
          totalPages={props.pagination.totalPages}
          hasNextPage={props.pagination.hasNextPage}
          hasPreviousPage={props.pagination.hasPreviousPage}
          onPageChange={props.onPageChange}
          onPageSizeChange={props.onPageSizeChange}
          loading={props.loading}
        />
      ) : null}
      <ConfirmDeleteModal
        open={Boolean(deleteSale)}
        onClose={() => setDeleteSale(null)}
        entityName={deleteSale ? adSaleClientLabel(deleteSale, tx) : "deal"}
        description={tx("The deal, its placements, finance transactions, and linked posts will be deleted from the system. Published posts will also be deleted from Telegram.")}
        onConfirm={async () => {
          if (!deleteSale) return;
          await props.onDeleteSale(deleteSale);
          setDeleteSale(null);
        }}
      />
    </div>
  );
}
