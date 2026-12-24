"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Eye } from "lucide-react";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { entityOptionIcon } from "@/components/ui/option-icon";
import { DateRangeInput } from "@/components/ui/primitives";
import { Button, Card, Input, Modal, Row, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import type { Account, TransactionCategory } from "@/lib/api";
import { formatDate } from "@/lib/date-format";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import type { FinanceTarget } from "../use-finance-editors";
import { linkedAdSaleHref } from "../linked-ad-sale-transaction";
import { useOperationsFeed, type Operation, type OperationFilters } from "./operations-feed";
import styles from "./money-v2.module.css";

function useDebounced(value: string) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [value]);
  return debounced;
}

function describe(operation: Operation, ru: boolean, timezone?: string) {
  const date = formatDate(operation.item.date, undefined, timezone);
  if (operation.kind === "transfer") {
    const { item } = operation;
    return {
      icon: <ArrowLeftRight size={18} />, tone: styles.plain,
      title: `${item.fromAccount?.name ?? "—"} → ${item.toAccount?.name ?? "—"}`,
      caption: [date, ru ? "Перевод" : "Transfer", item.description].filter(Boolean).join(" · "),
      amount: <DisplayMoneyAmount compact={false} money={item.displayReceipt ?? { amount: String(item.toAmount), currency: item.toCurrency }} />,
    };
  }
  const { item } = operation;
  const income = item.type === "income";
  const money = item.displayAmount ?? { amount: String(item.amount), currency: item.currency };
  const category = item.categoryRef?.name ?? item.category;
  return {
    icon: income ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />, tone: income ? styles.in : styles.out,
    title: item.description || category,
    caption: [date, item.account?.name, item.description && category].filter(Boolean).join(" · "),
    amount: <span className={income ? "text-emerald-300" : undefined}>{income ? "+" : "−"}<DisplayMoneyAmount compact={false} money={money} /></span>,
  };
}

export function OperationsV2({ ru, filters, onFilters, filtersOpen, accounts, categories, currency, timezone, onEdit, onDelete }: {
  ru: boolean;
  filters: OperationFilters;
  onFilters: (filters: OperationFilters) => void;
  filtersOpen: boolean;
  accounts: Account[];
  categories: TransactionCategory[];
  currency?: string;
  timezone?: string;
  onEdit: (target: FinanceTarget) => void;
  onDelete: (target: FinanceTarget) => void;
}) {
  const [pages, setPages] = useState(1);
  const [opened, setOpened] = useState<Operation | null>(null);
  const search = useDebounced(filters.search);
  const feed = useOperationsFeed({ ...filters, search }, pages, currency);
  const change = (next: Partial<OperationFilters>) => {
    setPages(1);
    onFilters({ ...filters, ...next });
  };
  const sheet = opened && describe(opened, ru, timezone);

  return (
    <>
      {filtersOpen && <SegmentedControl
        ariaLabel={ru ? "Показать" : "Show"}
        value={filters.show}
        // The transfers API has no text or category filter, so none stays set.
        onChange={(show) => change(show === "transfer" ? { show, search: "", categoryId: "" } : { show })}
        options={[
          { value: "all", label: ru ? "Всё" : "All" },
          { value: "income", label: ru ? "Доходы" : "Income" },
          { value: "expense", label: ru ? "Расходы" : "Expenses" },
          { value: "transfer", label: ru ? "Переводы" : "Transfers" },
        ]}
      />}
      {filtersOpen && (
        <Card className="grid gap-2 sm:grid-cols-2">
          {filters.show !== "transfer" && <Input aria-label={ru ? "Поиск" : "Search"} placeholder={ru ? "Поиск по названию" : "Search"} value={filters.search} onChange={(event) => change({ search: event.target.value })} />}
          <Select aria-label={ru ? "Счёт" : "Account"} value={filters.accountId} onChange={(event) => change({ accountId: event.target.value })}>
            <option value="">{ru ? "Все счета" : "All accounts"}</option>
            {accounts.map((account) => <option key={account.id} value={account.id} {...entityOptionIcon(account)}>{accountDisplayName(account)}</option>)}
          </Select>
          {filters.show !== "transfer" && (
            <Select aria-label={ru ? "Категория" : "Category"} value={filters.categoryId} onChange={(event) => change({ categoryId: event.target.value })}>
              <option value="">{ru ? "Все категории" : "All categories"}</option>
              {categories.map((category) => <option key={category.id} value={category.id} {...entityOptionIcon(category)}>{category.name}</option>)}
            </Select>
          )}
          <DateRangeInput from={filters.from} to={filters.to} onChange={({ from, to }) => change({ from, to })} />
        </Card>
      )}
      {filters.show === "all" && (filters.search || filters.categoryId) && (
        <p className="text-[13px] text-neutral-500">{ru ? "Переводы не участвуют в поиске и отборе по категории." : "Transfers are not searched or filtered by category."}</p>
      )}
      <div aria-busy={feed.loading}>
        {feed.error ? (
          <p role="alert" className="py-3 text-rose-300">{ru ? "Не удалось загрузить операции" : "Failed to load operations"}</p>
        ) : feed.loading && !feed.operations.length ? (
          <p role="status" className="py-3 text-neutral-500">{ru ? "Загружаю…" : "Loading…"}</p>
        ) : !feed.operations.length ? (
          <p className="py-3 text-neutral-500">{ru ? "Таких операций нет" : "No operations"}</p>
        ) : feed.operations.map((operation) => {
          const view = describe(operation, ru, timezone);
          const row = <Row avatar={<span className={`${styles.icon} ${view.tone}`}>{view.icon}</span>} title={view.title} caption={view.caption} amount={view.amount} />;
          const payment = operation.kind === "transaction" ? operation.item.adSalePayment : null;
          return (
            <div key={`${operation.kind}-${operation.item.id}`} className={styles.line}>
              {payment ? (
                <>
                  <Link className={styles.tap} href={linkedAdSaleHref(payment)}>{row}</Link>
                  <CardActionsMenu label={`${ru ? "Действия с операцией" : "Actions for"} ${view.title}`} triggerClassName="nx-more">
                    <CardMenuAction label={ru ? "Описание и детали" : "Details"} icon={<Eye size={16} />} onClick={() => onEdit({ kind: "transaction", item: (operation as Extract<Operation, { kind: "transaction" }>).item })} />
                  </CardActionsMenu>
                </>
              ) : (
                <button type="button" className={styles.tap} onClick={() => setOpened(operation)}>{row}</button>
              )}
            </div>
          );
        })}
      </div>
      {feed.more && (
        <Button variant="secondary" loading={feed.loading} onClick={() => setPages((value) => value + 1)}>
          {ru ? "Показать ещё" : "Show more"}
        </Button>
      )}
      <Modal open={!!opened} onClose={() => setOpened(null)} title={opened?.kind === "transfer" ? (ru ? "Перевод" : "Transfer") : (ru ? "Операция" : "Operation")}>
        {opened && sheet && (
          <div className="grid gap-3">
            <div>
              <div className="text-[36px] font-bold tabular-nums">{sheet.amount}</div>
              <div className="font-[640] wrap-anywhere">{sheet.title}</div>
              <div className="text-[13px] text-neutral-500">{sheet.caption}</div>
            </div>
            <Button onClick={() => { setOpened(null); onEdit(opened); }}>{ru ? "Изменить" : "Edit"}</Button>
            <Button variant="danger" onClick={() => { setOpened(null); onDelete(opened); }}>{ru ? "Удалить" : "Delete"}</Button>
          </div>
        )}
      </Modal>
    </>
  );
}
