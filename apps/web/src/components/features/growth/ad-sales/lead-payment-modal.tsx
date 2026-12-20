"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime } from "@/lib/date-format";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { telegramAdSalesApi, type Account } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { sent, text } from "@/lib/features/growth/payment-money";
import { invalidateTelegramAdSaleReads, invalidateTelegramAdSalesDerivedQueries, telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useI18n } from "@/providers/i18n-provider";
import { adSaleClientLabel } from "./ad-sales-sales-tab";
import { PaymentEditor } from "./ad-sales-sale-detail-editors";
import { resolvePaymentTime } from "./payment-time";

export function LeadPaymentModal({ accounts, timezone, onClose }: {
  accounts: Account[]; timezone: string; onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [payment, setPayment] = useState(() => {
    const first = accounts.find(a => a.isActive);
    const now = new Date();
    return { id: "leads", accountId: first?.id ?? "", currency: first?.currency ?? "",
      amount: "", notes: "", paidDate: channelLocalDateKey(now, timezone), paidTime: channelLocalTime(now, timezone) };
  });
  const params = { unpaidLeads: "true" as const, page, pageSize };
  const list = useQuery({
    queryKey: telegramAdSalesKeys.list(params),
    queryFn: ({ signal }) => telegramAdSalesApi.listSalesPage(params, signal),
  });
  const sales = Object.entries(counts).map(([saleId, value]) => ({ saleId, count: Number(value) }));
  const valid = sales.length > 0 && sales.length <= 100 && sales.every(({count}) => Number.isInteger(count) && count > 0 && count <= 2147483647);
  const { accountId, currency, amount } = payment;
  const unitPrice = Number(amount.replace(",", "."));
  const paidAt = resolvePaymentTime(payment.paidDate, payment.paidTime, timezone);
  const totalCount = valid ? sales.reduce((sum, s) => sum + s.count, 0) : 0;
  const total = text(sent(unitPrice) * BigInt(totalCount));
  const canPay = valid && accounts.some(a => a.id === accountId && a.currency === currency && a.isActive)
    && paidAt && /^\d+([.,]\d{1,2})?$/.test(amount) && Number.isFinite(unitPrice) && unitPrice > 0;
  const mutation = useMutation({
    mutationFn: (payload: Parameters<typeof telegramAdSalesApi.payLeads>[0]) => telegramAdSalesApi.payLeads(payload),
    onSuccess: (_, { sales }) => {
      void invalidateTelegramAdSaleReads(client, { lists: true });
      for (const {saleId} of sales) void invalidateTelegramAdSaleReads(client, { saleId });
      void invalidateTelegramAdSalesDerivedQueries(client, { availability: true, finance: true, recognition: true, analytics: true, channelSummaries: true, crmContacts: true });
      onClose();
    },
  });
  return <Modal open title={t("adSale.payLeads")} onClose={onClose} loading={mutation.isPending}>
    <div className="min-w-0 space-y-4">
      <PaymentEditor payment={payment} accounts={accounts} showNotes={false} amountLabel={t("adSale.pricePerLead")}
        onChange={patch => {
          const changedCurrency = patch.currency !== undefined && patch.currency !== currency;
          if (changedCurrency) setCounts({});
          setPayment(prev => ({ ...prev, ...patch, ...(changedCurrency && { amount: "" }) }));
        }} />
      <p className="text-sm text-neutral-400">{t("adSale.paymentHint")}</p>
      <div className="max-h-64 divide-y divide-neutral-800 overflow-y-auto">
        {list.isLoading && t("common.loading")}
        {list.data?.items.length === 0 && t("adSale.noLeads")}
        {list.data?.items.map(sale => {
          const label = adSaleClientLabel(sale);
          const date = sale.placements[0]?.scheduledAt;
          const checked = sale.id in counts;
          return <div key={sale.id} className="flex min-h-12 items-center gap-2 py-1">
            <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm has-disabled:opacity-50">
              <input className="size-4 shrink-0 accent-blue-500" type="checkbox" checked={checked} disabled={sale.settlementCurrency !== currency || (!checked && sales.length >= 100)}
                onChange={() => {
                  const next = { ...counts };
                  if (checked) delete next[sale.id]; else next[sale.id] = "";
                  setCounts(next);
                }} />
              <span className="min-w-0 break-words">{label} · {sale.settlementCurrency}
                <small className="block text-neutral-400">{[sale.title, date && formatDateTime(date, locale, timezone)].filter(Boolean).join(" · ") || sale.id}</small>
              </span>
            </label>
            {checked && <div className="w-24 shrink-0"><Input type="number" inputMode="numeric" min={1} max={2147483647} placeholder={t("adSale.leads")} aria-label={`${t("adSale.leads")} · ${label}`}
              value={counts[sale.id]} onChange={e => setCounts({ ...counts, [sale.id]: e.target.value })} /></div>}
          </div>;
        })}
      </div>
      {list.data && <Pagination {...list.data.pagination} cursorMode onPageChange={setPage}
        onPageSizeChange={size => { setPage(1); setPageSize(size); }} />}
      {(list.isError || mutation.isError) && <p role="alert">{t("adSale.leadError")}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite">
          <span className="text-xs text-neutral-400">{t("adSale.selectedLeads", { count: sales.length })}</span>
          <p className="break-all font-semibold">{t("adSale.totalLeads")} · {total} {currency}</p>
        </div>
        <Button disabled={!canPay || mutation.isPending}
          onClick={() => paidAt && mutation.mutate({ accountId, currency, paidAt: paidAt.toISOString(), unitPrice, sales })}>{t("adSale.recordPayment")}</Button>
      </div>
    </div>
  </Modal>;
}
