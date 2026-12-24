import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { DateInput } from "@/components/ui/primitives";
import { Input, SegmentedControl } from "@/components/ui/v2/primitives";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { useI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { shortDate } from "./day-label";
import { categoryName } from "./names";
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
  const { t } = useI18n();
  const { f, setPeriod, accounts } = useFilters(m);
  const { setAccountFilterFocused } = m;
  useEffect(() => setAccountFilterFocused(true), [setAccountFilterFocused]);
  const search = t("money.search");
  const show = t("money.show");
  const account = t("money.account");
  const category = t("money.category");
  const categories = (m.categories ?? []).filter(item => f.type === "all" || item.type === f.type);
  type Category = typeof categories[number];
  // A member may have a category named like the translation of a system one: the latter then keeps its stored name.
  const name = (item: Category) => categories.some(other => other !== item && other.type === item.type
    && categoryName(other, t) === categoryName(item, t)) ? item.name : categoryName(item, t);
  // "Other" exists among both income and expenses, so the same name says which one it is.
  const label = (item: Category) => categories.some(other => other !== item && name(other) === name(item))
    ? t(item.type === "income" ? "money.incomeCategory" : "money.expenseCategory", { name: name(item) }) : name(item);
  const dates = [["from", t("money.from")], ["to", t("money.to")]] as const;
  return <Window title={t("money.operations")} onClose={onClose}>
    <Input type="search" aria-label={search} placeholder={search} value={f.search} onChange={e => f.setSearch(e.target.value)} />
    <Heading>{show}</Heading>
    <SegmentedControl ariaLabel={show} value={f.type} onChange={type => { f.setType(type); f.setCategoryId(""); }}
      options={[{ value: "all", label: t("money.all") }, { value: "income", label: t("money.incomes") },
        { value: "expense", label: t("money.expenses") }]} />
    <Heading>{account}</Heading>
    <SegmentedControl ariaLabel={account} value={f.accountId} onChange={f.setAccountId}
      options={[{ value: "", label: t("money.allAccounts") },
        ...accounts.map(item => ({ value: item.id, label: accountDisplayName(item) }))]} />
    <Heading>{category}</Heading>
    <SegmentedControl ariaLabel={category} value={f.categoryId} onChange={id => f.setCategoryId(id === f.categoryId ? "" : id)}
      options={categories.map(item => ({ value: item.id, label: label(item) }))} />
    <Heading>{t("money.period")}</Heading>
    {dates.map(([key, label]) => <div key={key} className={styles.date}>
      <span>{label}</span>
      <DateInput className={styles.dateButton} aria-label={label} value={m.period[key]} onChange={e => setPeriod({ ...m.period, [key]: e.target.value })} />
    </div>)}
    {children}
  </Window>;
}

/** What narrows the list stays on the page, each with its own cross. */
export function FilterChips({ model: m, transfers }: { model: FinanceOverview; transfers?: boolean }) {
  const { t, locale } = useI18n();
  const ru = locale === "ru";
  const { f, setPeriod, account, category } = useFilters(m);
  const { from, to } = m.period;
  const chips: [string, () => void][] = [];
  if (!transfers) {
    if (f.accountId) chips.push([account ? accountDisplayName(account) : t("money.account"), () => f.setAccountId("")]);
    if (f.type !== "all") chips.push([f.type === "income" ? t("money.incomeOnly")
      : t("money.expensesOnly"), () => f.setType("all")]);
    if (f.categoryId) chips.push([category ? categoryName(category, t) : t("money.category"), () => f.setCategoryId("")]);
    if (f.search) chips.push([`«${f.search}»`, () => f.setSearch("")]);
  }
  if (from) chips.push([t("money.fromDate", { date: shortDate(from, ru, "UTC") }), () => setPeriod({ from: "", to })]);
  if (to) chips.push([t("money.toDate", { date: shortDate(to, ru, "UTC") }), () => setPeriod({ from, to: "" })]);
  if (!chips.length) return null;
  return <div className={styles.chosen}>{chips.map(([label, clear]) =>
    <button key={label} type="button" onClick={clear} aria-label={t("money.removeFilter", { name: label })}>
      {label}<X size={15} aria-hidden /></button>)}</div>;
}
