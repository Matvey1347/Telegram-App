"use client";

import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { InternalFinanceOverview, type SaleWindowProps } from "@/components/features/finance/internal/internal-finance-overview";
import { useAuth } from "@/hooks/use-auth";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";

// The deal window is large and opens on a tap only. The same one Today opens.
const SaleEditor = dynamic(() =>
  import("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor").then((module) => module.PublicationCalendarEventEditor));

/** The deal of an advertising payment, or the plain operation when the member may not see sales or the deal is gone. */
function SaleWindow({ saleId, onClose, fallback }: SaleWindowProps) {
  const allowed = workspaceCan(useAuth().workspace?.access, "adSales.sales.view");
  const displayCurrency = useFinanceValuationCurrency();
  // The window reads the deal by the same key, so this is not a second request.
  const sale = useQuery({
    queryKey: telegramAdSalesKeys.detail(saleId, displayCurrency),
    queryFn: () => telegramAdSalesApi.getSale(saleId, displayCurrency),
    enabled: allowed,
    retry: false,
  });
  // A deal opened before stays in the browser: once the server refuses it, it is not shown either.
  const refused = [403, 404].includes((sale.error as { response?: { status?: number } } | null)?.response?.status ?? 0);
  if (!allowed || (sale.isError && (refused || !sale.data))) return fallback;
  return <SaleEditor onClose={onClose} displayCurrency={displayCurrency}
    event={{ id: saleId, adSaleId: saleId, kind: "AD", channelId: "", scheduledAt: "", title: "", slotId: null }} />;
}

/** The host of the Finance page: joins Finance with the windows of other sections. */
export function FinanceScreen() {
  return <InternalFinanceOverview saleWindow={SaleWindow} />;
}
