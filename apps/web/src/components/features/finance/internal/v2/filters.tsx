import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { DateInput } from "@/components/ui/primitives";
import { Input, SegmentedControl } from "@/components/ui/v2/primitives";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { shortDate } from "./day-label";
import { Heading, Window } from "./window";
import styles from "./money.module.css";

function useFilters(m: FinanceOverview) {
  const f = m.transactionFilters;
  const setPeriod = (value: FinanceOverview["period"]) => {
    m.setPeriod(value);
    m.setTransactionPage(page => ({ ...page, page: 1 }));
    m.setTransferPage(page => ({ ...page, page: 1 }));
  };
  // The chosen account stays named before the full list arrives, archived ones included.
  const accounts = m.allAccounts.data ?? m.accounts.data?.items ?? [];
  const known = [...accounts, ...(m.transactions.data?.items ?? []).flatMap(item => item.account ? [item.account] : [])];
  const account = known.find(item => item.id === f.accountId);
  const category = m.categories?.find(item => item.id === f.categoryId);
  return { f, setPeriod, accounts, account, category };
}

/** The filters of Operations; every choice applies at once. */
export function FilterWindow({ model: m, onClose, children }: { model: FinanceOverview; onClose: () => void; children: ReactNode }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { f, setPeriod, accounts } = useFilters(m);
  const { setAccountFilterFocused } = m;
  useEffect(() => setAccountFilterFocused(true), [setAccountFilterFocused]);
  const search = ru ? "Поиск по названию" : "Search by name";
  const show = ru ? "Показать" : "Show";
  const account = ru ? "Счёт" : "Account";
  const category = ru ? "Категория" : "Category";
  const categories = (m.categories ?? []).filter(item => f.type === "all" || item.type === f.type);
  // "Other" exists among both income and expenses, so the same name says which one it is.
  const label = (item: typeof categories[number]) => categories.some(other => other !== item && other.name === item.name)
    ? `${item.name}, ${item.type === "income" ? (ru ? "доход" : "income") : (ru ? "расход" : "expense")}` : item.name;
  const dates = [["from", ru ? "С" : "From"], ["to", ru ? "По" : "To"]] as const;
  return <Window title={ru ? "Операции" : "Operations"} onClose={onClose}>
    <Input type="search" aria-label={search} placeholder={search} value={f.search} onChange={e => f.setSearch(e.target.value)} />
    <Heading>{show}</Heading>
    <SegmentedControl ariaLabel={show} value={f.type} onChange={type => { f.setType(type); f.setCategoryId(""); }}
      options={[{ value: "all", label: ru ? "Всё" : "All" }, { value: "income", label: ru ? "Доходы" : "Income" },
        { value: "expense", label: ru ? "Расходы" : "Expenses" }]} />
    <Heading>{account}</Heading>
    <SegmentedControl ariaLabel={account} value={f.accountId} onChange={f.setAccountId}
      options={[{ value: "", label: ru ? "Все счета" : "All accounts" },
        ...accounts.map(item => ({ value: item.id, label: accountDisplayName(item) }))]} />
    <Heading>{category}</Heading>
    <SegmentedControl ariaLabel={category} value={f.categoryId} onChange={id => f.setCategoryId(id === f.categoryId ? "" : id)}
      options={categories.map(item => ({ value: item.id, label: label(item) }))} />
    <Heading>{ru ? "Период" : "Period"}</Heading>
    {dates.map(([key, label]) => <div key={key} className={styles.date}>
      <span>{label}</span>
      <DateInput aria-label={label} value={m.period[key]} onChange={e => setPeriod({ ...m.period, [key]: e.target.value })} />
    </div>)}
    {children}
  </Window>;
}

/** What narrows the list stays on the page, each with its own cross. */
export function FilterChips({ model: m, transfers }: { model: FinanceOverview; transfers?: boolean }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { f, setPeriod, account, category } = useFilters(m);
  const { from, to } = m.period;
  const chips: [string, () => void][] = [];
  if (!transfers) {
    if (f.accountId) chips.push([account ? accountDisplayName(account) : ru ? "Счёт" : "Account", () => f.setAccountId("")]);
    if (f.type !== "all") chips.push([f.type === "income" ? (ru ? "только доходы" : "income only")
      : (ru ? "только расходы" : "expenses only"), () => f.setType("all")]);
    if (f.categoryId) chips.push([category?.name ?? (ru ? "Категория" : "Category"), () => f.setCategoryId("")]);
    if (f.search) chips.push([`«${f.search}»`, () => f.setSearch("")]);
  }
  if (from) chips.push([`${ru ? "с" : "from"} ${shortDate(from, ru, "UTC")}`, () => setPeriod({ from: "", to })]);
  if (to) chips.push([`${ru ? "по" : "to"} ${shortDate(to, ru, "UTC")}`, () => setPeriod({ from, to: "" })]);
  if (!chips.length) return null;
  return <div className={styles.chosen}>{chips.map(([label, clear]) =>
    <button key={label} type="button" onClick={clear} aria-label={(ru ? "Убрать фильтр: " : "Remove filter: ") + label}>
      {label}<X size={15} aria-hidden /></button>)}</div>;
}
