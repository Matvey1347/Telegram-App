"use client";

import Link from "@/components/navigation/link";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { formatDateTime } from "@/lib/date-format";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { CrmContactRevenue } from "./crm-contact-card-support";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useUiText } from "@/i18n/ui-text";

type Props = { contactId: string; conversationId: string; workspaceId: string; dealCount: number };

export function CrmInboxPurchases({ dealCount, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const tx = useUiText();
  return <section className="space-y-3 border-t border-neutral-800 pt-3">
    <button type="button" className="flex min-h-11 w-full items-center justify-between font-medium text-neutral-200" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{tx("Deals")} · {dealCount}</span><ChevronRight size={16} className={open ? "rotate-90" : ""} aria-hidden />
    </button>
    {open && <PurchaseList {...props} />}
  </section>;
}

function PurchaseList({ contactId, conversationId, workspaceId }: Omit<Props, "dealCount">) {
  const t = useCrmSalesCopy();
  const tx = useUiText();
  const sales = useInfiniteQuery({
    queryKey: telegramCrmKeys.purchases(contactId, undefined, "compact"),
    queryFn: ({ pageParam, signal }) => crmSalesWorkflowApi.purchases(contactId, pageParam, signal, undefined, "compact"),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.hasMore ? page.nextCursor : undefined,
    staleTime: 60_000,
  });
  const items = [...new Map(sales.data?.pages.flatMap((page) => page.items).map((item) => [item.id, item]) ?? []).values()];
  if (sales.isLoading) return <p role="status" className="text-xs text-neutral-400">{t("crmSales.loadingPurchases")}</p>;
  if (sales.error) return <div role="alert" className="space-y-2"><p>{t("crmSales.purchaseError")}</p><Button variant="secondary" onClick={() => void sales.refetch()}>{t("crmSales.retry")}</Button></div>;
  if (!items.length) return null;
  const returnTo = `/ad-sales/inbox?${new URLSearchParams({ conversationId, workspaceId, details: "1" })}`;
  return <div className="space-y-3">
    {items.map((sale) => {
      const placements = sale.placements.filter((placement) => placement.status !== "CANCELLED");
      const channels = [...new Set(placements.filter((placement) => !placement.network).map((placement) => placement.channel.title))];
      const networks = [...new Map(placements.flatMap((placement) => placement.network ? [[placement.network.id, placement.network] as const] : [])).values()];
      const payment = sale.status === "CANCELLED" ? tx("Cancelled") : sale.paymentStatus === "UNPAID" ? tx("Not paid") : sale.paymentStatus === "PARTIALLY_PAID" ? tx("Partially paid") : sale.paymentStatus === "PAID" || sale.paymentStatus === "OVERPAID" ? tx("Paid") : null;
      const advertised = sale.advertisedChannels ?? [];
      const agreed = sale.agreedByCurrency.filter((amount) => Number(amount.amount) !== 0);
      const amounts = agreed.length ? agreed : sale.receivedByCurrency.filter((amount) => Number(amount.amount) !== 0);
      return <Link key={sale.id} href={`/ad-sales/sales?${new URLSearchParams({ saleId: sale.id, returnTo })}`} className="block min-w-0 rounded-xl border border-neutral-700 bg-neutral-900/60 p-3 transition hover:border-neutral-500 hover:bg-neutral-800/60">
        {advertised.length ? advertised.map((channel) => <span key={channel.channelId ?? channel.title} className="flex min-w-0 items-center gap-2 font-medium text-neutral-100"><IconAvatar icon={channel.photoUrl ? { type: "image", id: channel.channelId ?? channel.title, name: channel.title, url: channel.photoUrl } : null} label={channel.title} size="xs" decorative /><span className="truncate">{channel.title}</span></span>) : sale.title ? <span className="block truncate font-medium text-neutral-100">{sale.title}</span> : null}
        <span className="mt-1 flex flex-wrap gap-x-2 text-xs text-neutral-400"><span>{sale.dealKind === "LEADS" ? tx("Leads") : tx("Advertising")}</span>{payment && <span>{payment}</span>}<span>{formatDateTime(sale.createdAt)}</span></span>
        {(networks.length > 0 || channels.length > 0) && <span className="mt-1 flex flex-wrap gap-2 text-xs text-neutral-400">{networks.map((network) => {
          const count = new Set(placements.filter((placement) => placement.network?.id === network.id).map((placement) => placement.channel.id)).size;
          return <span key={network.id} className="inline-flex min-w-0 max-w-full items-center gap-1 break-words"><IconAvatar icon={network.iconPresentation} label={network.name} size="xs" decorative />{network.name}{!sale.hasMorePlacements && network.channelCount && count < network.channelCount ? ` · ${tx("{count} of {total}", { count, total: network.channelCount })}` : null}</span>;
        })}{channels.map((channel) => <span key={channel} className="min-w-0 max-w-full break-words">{channel}</span>)}</span>}
        {amounts.length > 0 && <span className="mt-2 block text-sm font-semibold text-neutral-100"><CrmContactRevenue amounts={amounts} /></span>}
      </Link>;
    })}
    {sales.hasNextPage ? <Button variant="secondary" className="w-full" disabled={sales.isFetchingNextPage} onClick={() => void sales.fetchNextPage()}>{t("crmSales.loadMore")}</Button> : null}
  </div>;
}
