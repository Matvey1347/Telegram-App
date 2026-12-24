import { Direction } from "./direction";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowLeftRight, ChevronRight, Landmark, ListFilter, Plus, Tags } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, Modal, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { AccountList, BalanceHero } from "./accounts";
import { Ledger } from "./ledger";
import { Manage } from "./manage";
import styles from "./money.module.css";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}
const section = () => window.location.hash.slice(1) || "accounts";
const go = (id: string) => { window.location.hash = id; };

export function Money({ model }: { model: FinanceOverview }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const hash = useSyncExternalStore(subscribe, section, () => "accounts");
  const [cash, setCash] = useState(false);
  const [filters, setFilters] = useState(false);
  const { can, accounts, setEditor, accountScope, setAccountScope, accountPage, setAccountPage } = model;
  const ledger = hash === "transactions" || hash === "transfers";
  const manage = hash === "manage" || hash === "categories";
  useEffect(() => {
    if (hash !== "manage" && accountScope !== "all") {
      setAccountScope("all");
      setAccountPage({ page: 1, pageSize: 100 });
    }
  }, [hash, accountScope, setAccountScope, setAccountPage]);
  const title = ru ? "Деньги" : "Money";
  const record = ru ? "Записать деньги" : "Record money";
  const names = ru ? ["Счета", "Операции", "Аналитика"] : ["Accounts", "Operations", "Analytics"];
  const actions = [
    ["income", ru ? "Доход" : "Income"], ["expense", ru ? "Расход" : "Expense"],
    ["transfer", ru ? "Перевод между счетами" : "Transfer between accounts"],
  ] as const;
  const switchTo = (id: string) => {
    setFilters(false);
    go(id);
  };
  return <div className={styles.page}>
    <PageHeader title={title} menu={{ label: ru ? "Ещё" : "More", children: <>
      {ledger && <CardMenuAction label={ru ? "Фильтры" : "Filters"} icon={<ListFilter size={18} />}
        onClick={() => setFilters(!filters)} />}
      {can.canCreate && <CardMenuAction label={actions[2][1]} icon={<ArrowLeftRight size={18} />} onClick={() => setEditor({ kind: "transfer" })} />}
      <CardMenuAction label={ru ? "Все переводы" : "All transfers"} icon={<ArrowLeftRight size={18} />} onClick={() => switchTo("transfers")} />
      <CardMenuAction label={ru ? "Счета и итоги" : "Accounts and totals"} icon={<Landmark size={18} />} onClick={() => switchTo("manage")} />
      <CardMenuAction label={ru ? "Категории" : "Categories"} icon={<Tags size={18} />} onClick={() => switchTo("categories")} />
    </> }} />
    <SectionTabs label={title} tabs={[
      { id: "accounts", label: names[0], active: !ledger, onSelect: () => switchTo("accounts") },
      { id: "transactions", label: names[1], active: ledger, onSelect: () => switchTo("transactions") },
      { id: "analytics", label: names[2], active: false, href: "/analytics" },
    ]} />
    {!ledger && !manage && <BalanceHero scope="all" />}
    {!manage && can.canCreate && <Button className="w-full !min-h-[50px]" onClick={() => setCash(true)}><Plus size={20} />{record}</Button>}
    {ledger ? <Ledger model={model} transfers={hash === "transfers"} filters={filters} /> :
      manage ? <Manage model={model} categories={hash === "categories"} /> : <>
        <h2 className="mt-[22px] text-lg font-semibold">{names[0]}</h2>
        {accounts.error ? <p role="alert">{ru ? "Не удалось загрузить счета" : "Could not load accounts"}</p> :
          accounts.isLoading || accounts.isPlaceholderData || accountScope !== "all" ? <p role="status">…</p> :
          !accounts.data?.items.length ? (can.canCreate ? <Button variant="secondary" onClick={() => setEditor({ kind: "account" })}>
            <Plus size={18} />{ru ? "Новый счёт" : "New account"}</Button> : <p>{ru ? "Пока пусто" : "No results"}</p>) :
          <AccountList items={accounts.data.items} complete={accounts.data.pagination.totalPages <= 1}
            onOpen={account => { model.transactionFilters.setSearch("");
              model.transactionFilters.setType("all");
              model.transactionFilters.setAccountId(account.id);
              switchTo("transactions"); }} />}
        {accounts.data && <FinancePagination data={accounts.data.pagination} loading={accounts.isFetching}
          state={accountPage} setState={setAccountPage} />}
      </>}
    <Modal open={cash} onClose={() => setCash(false)} title={<span className={styles.cash}>{record}</span>} closeLabel={ru ? "Закрыть" : "Close"}>
      {actions.map(([kind, label]) => <button key={kind} className={styles.row} onClick={() => {
        setCash(false);
        setEditor(kind === "transfer" ? { kind } : { kind: "transaction", type: kind });
      }}><Direction kind={kind} />{label}<ChevronRight size={16} className="ml-auto text-neutral-500" /></button>)}
    </Modal>
  </div>;
}
