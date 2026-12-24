import { useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import type { Transaction } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { linkedAdSaleHref, paymentNeedsReview } from "../linked-ad-sale-transaction";
import { Amount } from "./accounts";
import { dayLabel } from "./day-label";
import { Direction } from "./direction";
import { FilterChips } from "./filters";
import { Detail } from "./window";
import styles from "./money.module.css";

const categoryName = (t: Transaction) => t.categoryRef?.name ?? t.category;
const shown = (t: Transaction) => t.displayAmount ?? { amount: String(t.amount), currency: t.currency };

function Flow({ rows, partial }: { rows: Transaction[]; partial: boolean }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const currency = shown(rows[0]).currency;
  if (rows.some(t => shown(t).currency !== currency || t.displayAmount?.rateUnavailable)) return null;
  const sum = (type: Transaction["type"]) => rows.reduce((a, t) => a + (t.type === type ? Number(shown(t).amount) : 0), 0);
  return <p className="my-3 text-sm text-neutral-500">
    {partial && (ru ? "На странице · " : "On this page · ")}
    {ru ? "Пришло " : "Received "}<Amount money={{ currency, amount: String(sum("income")) }} />,
    {ru ? " ушло " : " spent "}<Amount money={{ currency, amount: String(sum("expense")) }} />
  </p>;
}

export function Ledger({ model: m }: { model: FinanceOverview }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [detail, setDetail] = useState<Transaction>();
  const { transactions: query } = m;
  const rows = query.data?.items ?? [];
  return <>
    <FilterChips model={m} />
    {query.error ? <p role="alert">{ru ? "Ошибка загрузки" : "Could not load operations"}</p> :
      query.isLoading || query.isPlaceholderData ? <p role="status">…</p> :
      !query.data?.items.length ? <p className="mt-4">{ru ? "Таких операций нет" : "No matching operations"}</p> :
      <>
        <Flow rows={rows} partial={query.data.pagination.totalPages > 1} />
        {rows.map(item => {
          const linked = item.adSalePayment;
          const edit = () => m.setEditor({ kind: "transaction", item });
          const label = linked?.saleTitle || item.description || categoryName(item);
          const content = <><Direction kind={item.type} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="line-clamp-2 min-w-0">{label}</span>
                <span className={"shrink-0 whitespace-nowrap" + (item.type === "income" ? " text-emerald-300" : "")}>
                  {item.type === "income" ? "+" : "−"}<Amount money={shown(item)} /></span>
              </span>
              {linked?.kind === "reversal" ? <small className="block text-rose-300">{ru ? "Сторно оплаты" : "Payment reversal"}</small>
                : linked?.status === "VOIDED" && <small className="block text-rose-300">{ru ? "Оплата отменена" : "Voided payment"}</small>}
              {linked && paymentNeedsReview(linked, item.date) && <small className="block text-amber-300">
                {ru ? "Требует проверки" : "Requires review"}</small>}
              <span className={styles.caption}>
                <span className="min-w-0 flex-1 truncate">{[dayLabel(item.date, ru, m.timezone), item.account?.name].filter(Boolean).join("\u00a0 ·\u00a0 ")}</span>
                {shown(item).currency !== item.currency && <span><Amount money={{ amount: String(item.amount), currency: item.currency }} /></span>}
              </span>
            </span></>;
          return <div key={item.id} className={styles.row}>
            {linked ? <>
              <Link className="flex min-w-0 flex-1 items-center gap-3" href={linkedAdSaleHref(linked)}>{content}</Link>
              <button className="grid size-11 place-items-center" aria-label={ru ? "Детали оплаты" : "Payment details"} onClick={edit}><Info size={18} /></button>
            </> : <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setDetail(item)}>{content}</button>}
          </div>;
        })}
      </>}
    {detail && <Detail onClose={() => setDetail(undefined)} title={ru ? "Операция" : "Operation"}
      remove={{ label: ru ? "Удалить операцию" : "Delete operation", onClick: () => m.setDeleting({ kind: "transaction", item: detail }) }}
      edit={{ caption: ru ? "сумма, счёт, дата, категория" : "amount, account, date, category",
        onClick: () => m.setEditor({ kind: "transaction", item: detail }) }}>
      <div className="pt-1 pb-4 text-center">
        <strong className={"block text-4xl font-bold tracking-[-.04em]" + (detail.type === "income" ? " text-emerald-300" : "")}>
          {detail.type === "income" ? "+" : "−"}<Amount money={shown(detail)} /></strong>
        <b className="mt-2 block text-[15px] font-[640] wrap-anywhere">{detail.description || categoryName(detail)}</b>
        <p className="mt-1 text-[13px] text-neutral-500">{[dayLabel(detail.date, ru, m.timezone), detail.account?.name,
          detail.description && categoryName(detail), detail.member?.user.name, detail.telegramChannel?.title].filter(Boolean).join(", ")}</p>
      </div>
    </Detail>}
    {query.data && <FinancePagination data={query.data.pagination} loading={query.isFetching}
      state={m.transactionPage} setState={m.setTransactionPage} />}
  </>;
}
