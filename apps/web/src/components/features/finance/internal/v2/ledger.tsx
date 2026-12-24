import Link from "next/link";
import { Info } from "lucide-react";
import { DateRangeInput } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import type { Transaction } from "@/lib/api";
import { formatDate } from "@/lib/date-format";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinanceActionMenu } from "../finance-action-menu";
import { FinanceTransactionFilterToolbar } from "../finance-transaction-filter-toolbar";
import { FinancePagination } from "../finance-pagination";
import { linkedAdSaleHref, paymentNeedsReview } from "../linked-ad-sale-transaction";
import { Amount } from "./accounts";
import { Direction } from "./direction";
import styles from "./money.module.css";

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

export function Ledger({ model: m, transfers, filters }: { model: FinanceOverview; transfers: boolean; filters: boolean }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { transactionFilters: f, transactions, period, accounts, allAccounts } = m;
  const query = transfers ? m.transfers : transactions;
  const active = period.from || period.to || (!transfers && (f.accountId || f.categoryId || f.type !== "all" || f.search));
  const rows = transactions.data?.items ?? [];
  return <>
    {transfers && <h2 className="mt-4 text-lg font-semibold">{ru ? "Переводы между счетами" : "Transfers between accounts"}</h2>}
    {(filters || active) && <div className="my-3 space-y-3">
      <DateRangeInput {...period} onChange={value => {
        m.setPeriod(value);
        m.setTransactionPage(page => ({ ...page, page: 1 }));
        m.setTransferPage(page => ({ ...page, page: 1 }));
      }} />
      {!transfers && <>
        <SegmentedControl value={f.type} onChange={f.setType} ariaLabel={ru ? "Тип" : "Type"}
          options={[{ value: "all", label: ru ? "Все" : "All" }, { value: "income", label: ru ? "Доход" : "Income" },
            { value: "expense", label: ru ? "Расход" : "Expense" }]} />
        <FinanceTransactionFilterToolbar accounts={allAccounts.data ?? accounts.data?.items ?? []} categories={m.categories ?? []}
          search={f.search} accountId={f.accountId} categoryId={f.categoryId} onSearchChange={f.setSearch}
          onAccountChange={f.setAccountId} onAccountFocus={() => m.setAccountFilterFocused(true)} onCategoryChange={f.setCategoryId} />
      </>}
    </div>}
    {query.error ? <p role="alert">{ru ? "Ошибка загрузки" : "Could not load operations"}</p> :
      query.isLoading || query.isPlaceholderData ? <p role="status">…</p> :
      !query.data?.items.length ? <p className="mt-4">{ru ? "Таких операций нет" : "No matching operations"}</p> :
      transfers ? m.transfers.data?.items.map(item => <div key={item.id} className={styles.row}>
        <Direction kind="transfer" />
        <button className="min-w-0 flex-1 text-left" onClick={() => m.setEditor({ kind: "transfer", item })}>
          {item.fromAccount?.name} → {item.toAccount?.name}
          <span className={styles.caption}>{formatDate(item.date, undefined, m.timezone)} {item.description}</span>
        </button>
        <span className="max-w-[35%] text-right">
          <Amount money={item.displayWithdrawal ?? { currency: item.fromCurrency, amount: String(-item.fromAmount) }} />
          <span className="block text-emerald-300"><Amount money={item.displayReceipt ?? { currency: item.toCurrency, amount: String(item.toAmount) }} /></span>
        </span>
        <FinanceActionMenu label={item.description || "transfer"} onEdit={() => m.setEditor({ kind: "transfer", item })}
          onDelete={() => m.setDeleting({ kind: "transfer", item })} />
      </div>) : <>
        <Flow rows={rows} partial={query.data.pagination.totalPages > 1} />
        {rows.map(item => {
          const linked = item.adSalePayment;
          const edit = () => m.setEditor({ kind: "transaction", item });
          const label = linked?.saleTitle || item.description || item.categoryRef?.name || item.category;
          const content = <><Direction kind={item.type} />
            <span className="min-w-0 flex-1">{label}
              {linked?.kind === "reversal" ? <small className="block text-rose-300">{ru ? "Сторно оплаты" : "Payment reversal"}</small>
                : linked?.status === "VOIDED" && <small className="block text-rose-300">{ru ? "Оплата отменена" : "Voided payment"}</small>}
              {linked && paymentNeedsReview(linked, item.date) && <small className="block text-amber-300">
                {ru ? "Требует проверки" : "Requires review"}</small>}
              <span className={styles.caption}>{[formatDate(item.date, undefined, m.timezone), item.account?.name,
                item.description && (item.categoryRef?.name ?? item.category)].filter(Boolean).join(" · ")}</span></span>
            <span className={item.type === "income" ? "text-emerald-300" : ""}>
              {item.type === "income" ? "+" : "−"}<Amount money={shown(item)} />
              {shown(item).currency !== item.currency && <small className="block text-neutral-500">
                <Amount money={{ amount: String(item.amount), currency: item.currency }} /></small>}
            </span></>;
          return <div key={item.id} className={styles.row}>
            {linked ? <>
              <Link className="flex min-w-0 flex-1 items-center gap-3" href={linkedAdSaleHref(linked)}>{content}</Link>
              <button className="grid size-11 place-items-center" aria-label={ru ? "Детали оплаты" : "Payment details"} onClick={edit}><Info size={18} /></button>
            </> : <>
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={edit}>{content}</button>
              <FinanceActionMenu label={label} onEdit={edit} onDelete={() => m.setDeleting({ kind: "transaction", item })} />
            </>}
          </div>;
        })}
      </>}
    {query.data && <FinancePagination data={query.data.pagination} loading={query.isFetching}
      state={transfers ? m.transferPage : m.transactionPage} setState={transfers ? m.setTransferPage : m.setTransactionPage} />}
  </>;
}
