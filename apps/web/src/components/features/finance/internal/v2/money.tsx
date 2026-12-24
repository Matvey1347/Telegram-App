import { Direction } from "./direction";
import { useState, useSyncExternalStore } from "react";
import { MoreVertical, Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { Account } from "@/lib/api";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { AccountList, BalanceHero } from "./accounts";
import { FilterWindow } from "./filters";
import { Ledger } from "./ledger";
import { HowResult } from "./how-result";
import { AccountsWindow, CategoriesWindow, TransfersWindow } from "./manage";
import { Window, WindowRow } from "./window";
import styles from "./money.module.css";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}
const section = () => window.location.hash.slice(1) || "accounts";
const go = (id: string) => { window.location.hash = id; };
/** Windows with their own address and the tab an old link opens them over; inside the page it is `#tab/window`. */
const WINDOWS: Record<string, string> = { manage: "accounts", categories: "accounts", result: "accounts", transfers: "transactions" };

export function Money({ model }: { model: FinanceOverview }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const hash = useSyncExternalStore(subscribe, section, () => "accounts");
  const [opened, setOpened] = useState<"cash" | "more" | null>(null);
  const close = () => setOpened(null);
  const { accounts, setEditor, accountPage, setAccountPage } = model;
  const [first, second = first] = hash.split("/");
  const tab = (WINDOWS[first] ?? first) === "transactions" ? "transactions" : "accounts";
  const ledger = tab === "transactions";
  const show = (id: string) => switchTo(`${tab}/${id}`);
  // Closing a window is not a step to come back to.
  const hide = () => window.location.replace("#" + tab);
  const openAccount = (account: Account) => {
    model.transactionFilters.setSearch("");
    model.transactionFilters.setType("all");
    model.transactionFilters.setAccountId(account.id);
    switchTo("transactions");
  };
  const title = ru ? "Деньги" : "Money";
  const record = ru ? "Записать деньги" : "Record money";
  const names = ru ? ["Счета", "Операции", "Аналитика"] : ["Accounts", "Operations", "Analytics"];
  const actions = [
    ["income", ru ? "Доход" : "Income"], ["expense", ru ? "Расход" : "Expense"],
    ["transfer", ru ? "Перевод между счетами" : "Transfer between accounts"],
  ] as const;
  const switchTo = (id: string) => {
    close();
    go(id);
  };
  const transfersRow = <WindowRow title={ru ? "Все переводы" : "All transfers"} onClick={() => show("transfers")} />;
  const categoriesRow = <WindowRow title={ru ? "Категории" : "Categories"} onClick={() => show("categories")} />;
  return <div className={styles.page}>
    <PageHeader title={title} action={<button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog"
      aria-label={ru ? "Ещё" : "More"} onClick={() => setOpened("more")}><MoreVertical size={20} /></button>} />
    <SectionTabs label={title} tabs={[
      { id: "accounts", label: names[0], active: !ledger, onSelect: () => switchTo("accounts") },
      { id: "transactions", label: names[1], active: ledger, onSelect: () => switchTo("transactions") },
      { id: "analytics", label: names[2], active: false, href: "/analytics" },
    ]} />
    {!ledger && <BalanceHero scope="all" />}
    <Button className="w-full !min-h-[50px] !font-semibold" onClick={() => setOpened("cash")}><Plus size={20} />{record}</Button>
    {ledger ? <Ledger model={model} /> : <>
        <h2 className="mt-[22px] text-lg font-semibold">{names[0]}</h2>
        {accounts.error ? <p role="alert">{ru ? "Не удалось загрузить счета" : "Could not load accounts"}</p> :
          accounts.isLoading || accounts.isPlaceholderData ? <p role="status">…</p> :
          !accounts.data?.items.length ? <Button variant="secondary" onClick={() => setEditor({ kind: "account" })}>
            <Plus size={18} />{ru ? "Новый счёт" : "New account"}</Button> :
          <AccountList items={accounts.data.items} complete={accounts.data.pagination.totalPages <= 1}
            onOpen={openAccount} />}
        {accounts.data && <FinancePagination data={accounts.data.pagination} loading={accounts.isFetching}
          state={accountPage} setState={setAccountPage} />}
      </>}
    {opened === "cash" && <Window title={record} onClose={close}>
      {actions.map(([kind, label]) => <WindowRow key={kind} icon={<Direction kind={kind} />} title={label} onClick={() => {
        close();
        setEditor(kind === "transfer" ? { kind } : { kind: "transaction", type: kind });
      }} />)}
    </Window>}
    {opened === "more" && (ledger ? <FilterWindow model={model} onClose={close}>{transfersRow}{categoriesRow}</FilterWindow> :
      <Window title={title} onClose={close}>
        <WindowRow title={ru ? "Счета и итоги" : "Accounts and totals"} onClick={() => show("manage")}
          caption={ru ? "мои, системные, архив" : "mine, system, archived"} />
        {transfersRow}{categoriesRow}
        <WindowRow title={ru ? "Как считается результат" : "How the result is counted"} onClick={() => show("result")} />
        <div className="mt-3"><WindowRow title={actions[2][1]} onClick={() => { close(); setEditor({ kind: "transfer" }); }} /></div>
      </Window>)}
    {second === "manage" && <AccountsWindow model={model} onClose={hide} onOperations={openAccount} />}
    {second === "transfers" && <TransfersWindow model={model} onClose={hide} />}
    {second === "categories" && <CategoriesWindow model={model} onClose={hide} />}
    {second === "result" && <HowResult onClose={hide} />}
  </div>;
}
