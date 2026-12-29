"use client";

import Link from "@/components/navigation/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { CircleDollarSign, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { formatDateTime } from "@/lib/date-format";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { CrmContactRevenue } from "./crm-contact-card-support";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useUiText } from "@/i18n/ui-text";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";

export function CrmInboxPurchases({ contactId, conversationId, workspaceId }: { contactId: string; conversationId: string; workspaceId: string }) {
  const t = useCrmSalesCopy();
  const tx = useUiText();
  const displayCurrency = useFinanceValuationCurrency();
  const sales = useInfiniteQuery({
    queryKey: telegramCrmKeys.purchases(contactId, displayCurrency),
    queryFn: ({ pageParam, signal }) => crmSalesWorkflowApi.purchases(contactId, pageParam, signal, displayCurrency),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.hasMore ? page.nextCursor : undefined,
    staleTime: 60_000,
  });
  const summary = sales.data?.pages[0]?.summary;
  const items = [...new Map(sales.data?.pages.flatMap((page) => page.items).map((item) => [item.id, item]) ?? []).values()];
  if (sales.isLoading) return <p role="status" className="text-xs text-neutral-400">{t("crmSales.loadingPurchases")}</p>;
  if (sales.error) return <div role="alert" className="space-y-2"><p>{t("crmSales.purchaseError")}</p><Button variant="secondary" onClick={() => void sales.refetch()}>{t("crmSales.retry")}</Button></div>;
  if (!items.length) return null;
  const returnTo = `/ad-sales/inbox?${new URLSearchParams({ conversationId, workspaceId, details: "1" })}`;
  return <section className="space-y-3 border-t border-neutral-800 pt-3"><h3 className="font-medium text-neutral-200">{t("crmSales.purchases")}</h3>
    {summary && summary.dealCount > 1 ? <div className="rounded-lg border border-neutral-700 bg-neutral-900 p-3">
      <div className="flex items-center gap-2 text-xs text-neutral-400"><CircleDollarSign size={15} aria-hidden />{t("crmSales.purchases")}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-semibold text-neutral-100"><span>{summary.dealCount} ·</span><CrmContactRevenue amounts={summary.receivedByCurrency} /></div>
      {summary.lastPurchaseAt ? <p className="mt-1 text-xs text-neutral-500">{t("crmSales.lastPurchase")}: {formatDateTime(summary.lastPurchaseAt)}</p> : null}
    </div> : null}
    {items.map((sale) => {
      const channels = [...new Set(sale.placements.map((placement) => placement.channel.title))];
      const networks = [...new Map(sale.placements.flatMap((placement) => placement.network ? [[placement.network.id, placement.network] as const] : [])).values()];
      const allHaveNetwork = sale.placements.length > 0 && sale.placements.every((placement) => placement.network);
      const payment = sale.status === "CANCELLED" ? null : sale.paymentStatus === "UNPAID" ? tx("Not paid") : sale.paymentStatus === "PARTIALLY_PAID" ? tx("Partially paid") : null;
      return <Link key={sale.id} href={`/ad-sales/sales?${new URLSearchParams({ saleId: sale.id, returnTo })}`} className="block min-w-0 rounded-xl border border-neutral-700 bg-neutral-900/60 p-3 transition hover:border-neutral-500 hover:bg-neutral-800/60">
        <span className="flex items-start gap-2"><CircleDollarSign size={17} className="mt-0.5 shrink-0 text-emerald-400" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate font-medium text-neutral-100">{sale.title || t("crmSales.openDeal")}</span><span className="mt-1 block text-xs text-neutral-400">{formatDateTime(sale.createdAt)}</span></span><ChevronRight size={16} className="shrink-0 text-neutral-500" aria-hidden /></span>
        {(sale.dealKind === "LEADS" || payment) && <span className="mt-1 flex flex-wrap gap-2 text-xs text-neutral-400">{sale.dealKind === "LEADS" && <span>{tx("Leads")}</span>}{payment && <span className="text-amber-400">{payment}</span>}</span>}
        {allHaveNetwork ? <span className="mt-1 flex flex-wrap gap-2 text-xs text-neutral-400">{networks.map((network) => <span key={network.id} className="inline-flex items-center gap-1"><IconAvatar icon={network.iconPresentation} label={network.name} size="xs" decorative />{network.name}</span>)}</span>
          : channels.length ? <span className="mt-1 block truncate text-xs text-neutral-400" title={channels.join(" · ")}>{channels.join(" · ")}</span> : null}
        <span className="mt-2 block text-sm font-semibold text-neutral-100"><CrmContactRevenue amounts={sale.receivedByCurrency} /></span>
      </Link>;
    })}
    {sales.hasNextPage ? <Button variant="secondary" className="w-full" disabled={sales.isFetchingNextPage} onClick={() => void sales.fetchNextPage()}>{t("crmSales.loadMore")}</Button> : null}
  </section>;
}
