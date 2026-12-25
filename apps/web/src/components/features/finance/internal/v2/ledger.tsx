import { useRef, useState } from "react";
import type { Transaction } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import type { FinanceOverview, InternalFinanceOverviewProps } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { linkedAdSaleEditable, paymentNeedsReview } from "../linked-ad-sale-transaction";
import { Amount } from "./accounts";
import { dayLabel } from "./day-label";
import { Direction } from "./direction";
import { FilterChips } from "./filters";
import { operationCategory, operationTitle } from "./names";
import { Detail } from "./window";
import styles from "./money.module.css";
import { channelName } from "@/lib/channel-name";

const shown = (t: Transaction) => t.displayAmount ?? { amount: String(t.amount), currency: t.currency };

function Flow({ rows, partial }: { rows: Transaction[]; partial: boolean }) {
  const { t } = useI18n();
  const currency = shown(rows[0]).currency;
  if (rows.some(row => shown(row).currency !== currency || row.displayAmount?.rateUnavailable)) return null;
  const sum = (type: Transaction["type"]) => rows.reduce((a, row) => a + (row.type === type ? Number(shown(row).amount) : 0), 0);
  return <p className="my-3 text-sm text-neutral-500">
    {partial && t("money.onThisPage") + " "}
    {t("money.received")} <Amount money={{ currency, amount: String(sum("income")) }} />, {t("money.spent")} <Amount money={{ currency, amount: String(sum("expense")) }} />
  </p>;
}

function Operation({ item, model: m, onClose }: { item: Transaction; model: FinanceOverview; onClose: () => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const payment = item.adSalePayment;
  const title = operationTitle(item, t);
  const category = operationCategory(item, t);
  const edit = (caption: string) => ({ caption, onClick: () => m.setEditor({ kind: "transaction" as const, item }) });
  return <Detail onClose={onClose} title={t("money.operation")}
    // A payment is changed and deleted in its deal; here only its note.
    remove={payment ? undefined : { label: t("money.deleteOperation"), onClick: () => m.setDeleting({ kind: "transaction", item }) }}
    edit={!payment ? edit(t("money.operationParts")) : linkedAdSaleEditable(payment) ? edit(t("money.paymentNote")) : undefined}>
    <div className="pt-1 pb-4 text-center">
      <strong className={"flex items-center justify-center gap-1 text-4xl font-bold tracking-[-.04em]" + (item.type === "income" ? " text-emerald-300" : "")}>
        <Direction kind={item.type} label={t(`money.${item.type}`)} />
        <span>{item.type === "income" ? "+" : "−"}<Amount money={shown(item)} /></span></strong>
      <b className="mt-2 block text-[15px] font-[640] wrap-anywhere">{title || category}</b>
      <p className="mt-1 text-[13px] text-neutral-500">{[dayLabel(item.date, i18n, m.timezone), item.account?.name,
        title && category, item.member?.user.name, channelName(item.telegramChannel?.title)].filter(Boolean).join(", ")}</p>
    </div>
  </Detail>;
}

export function Ledger({ model: m, saleWindow: SaleWindow }: { model: FinanceOverview } & InternalFinanceOverviewProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const [detail, setDetail] = useState<Transaction>();
  const { transactions: query } = m;
  const rows = query.data?.items ?? [];
  const opener = useRef<HTMLElement>(null);
  const close = () => {
    setDetail(undefined);
    // The deal window does not give the focus back by itself; whatever opens next keeps its own.
    requestAnimationFrame(() => { if (document.activeElement === document.body) opener.current?.focus({ preventScroll: true }); });
  };
  const plain = detail && <Operation item={detail} model={m} onClose={close} />;
  return <>
    <FilterChips model={m} />
    {query.error ? <p role="alert">{t("money.operationsFailed")}</p> :
      query.isLoading || query.isPlaceholderData ? <p role="status">…</p> :
      !query.data?.items.length ? <p className="mt-4">{t("money.noOperations")}</p> :
      <>
        <Flow rows={rows} partial={query.data.pagination.totalPages > 1} />
        {rows.map(item => {
          const linked = item.adSalePayment;
          return <button type="button" key={item.id} className={styles.row} onClick={e => { opener.current = e.currentTarget; setDetail(item); }}>
            <Direction kind={item.type} label={t(`money.${item.type}`)} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="line-clamp-2 min-w-0">{operationTitle(item, t) || operationCategory(item, t)}</span>
                <span className={"shrink-0 whitespace-nowrap" + (item.type === "income" ? " text-emerald-300" : "")}>
                  {item.type === "income" ? "+" : "−"}<Amount money={shown(item)} /></span>
              </span>
              {linked?.kind === "reversal" ? <small className="block text-rose-300">{t("money.reversal")}</small>
                : linked?.status === "VOIDED" && <small className="block text-rose-300">{t("money.voided")}</small>}
              {linked && paymentNeedsReview(linked, item.date) && <small className="block text-amber-300">
                {t("money.needsReview")}</small>}
              <span className={styles.caption}>
                <span className="min-w-0 flex-1 truncate">{[dayLabel(item.date, i18n, m.timezone), item.account?.name].filter(Boolean).join("\u00a0 ·\u00a0 ")}</span>
                {shown(item).currency !== item.currency && <span><Amount money={{ amount: String(item.amount), currency: item.currency }} /></span>}
              </span>
            </span>
          </button>;
        })}
      </>}
    {detail && (detail.adSalePayment && SaleWindow
      ? <SaleWindow saleId={detail.adSalePayment.saleId} onClose={close} fallback={plain} /> : plain)}
    {query.data && <FinancePagination data={query.data.pagination} loading={query.isFetching}
      state={m.transactionPage} setState={m.setTransactionPage} />}
  </>;
}
