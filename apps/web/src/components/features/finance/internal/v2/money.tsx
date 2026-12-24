import { Direction } from "./direction";
import { useEffect, useState, useSyncExternalStore } from "react";
import { MoreVertical, Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { AccountList, BalanceHero } from "./accounts";
import { FilterWindow } from "./filters";
import { Ledger } from "./ledger";
import { Manage } from "./manage";
import { Window, WindowRow } from "./window";
import styles from "./money.module.css";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}
const section = () => window.location.hash.slice(1) || "accounts";
const go = (id: string) => { window.location.hash = id; };

export function Money({ model }: { model: FinanceOverview }) {
  const { t } = useI18n();
  const hash = useSyncExternalStore(subscribe, section, () => "accounts");
  const [opened, setOpened] = useState<"cash" | "more" | null>(null);
  const close = () => setOpened(null);
  const { accounts, setEditor, accountScope, setAccountScope, accountPage, setAccountPage } = model;
  const ledger = hash === "transactions" || hash === "transfers";
  const manage = hash === "manage" || hash === "categories";
  useEffect(() => {
    if (hash !== "manage" && accountScope !== "all") {
      setAccountScope("all");
      setAccountPage({ page: 1, pageSize: 100 });
    }
  }, [hash, accountScope, setAccountScope, setAccountPage]);
  const title = t("money.title");
  const record = t("money.record");
  const names = [t("money.accounts"), t("money.operations"), t("money.analytics")];
  const actions = [
    ["income", t("money.income")], ["expense", t("money.expense")],
    ["transfer", t("money.betweenAccounts")],
  ] as const;
  const switchTo = (id: string) => {
    close();
    go(id);
  };
  const transfersRow = <WindowRow title={t("money.allTransfers")} onClick={() => switchTo("transfers")} />;
  const categoriesRow = <WindowRow title={t("money.categories")} onClick={() => switchTo("categories")} />;
  return <div className={styles.page}>
    <PageHeader title={title} action={<button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog"
      aria-label={t("money.more")} onClick={() => setOpened("more")}><MoreVertical size={20} /></button>} />
    <SectionTabs label={title} tabs={[
      { id: "accounts", label: names[0], active: !ledger, onSelect: () => switchTo("accounts") },
      { id: "transactions", label: names[1], active: ledger, onSelect: () => switchTo("transactions") },
      { id: "analytics", label: names[2], active: false, href: "/analytics" },
    ]} />
    {!ledger && !manage && <BalanceHero scope="all" />}
    {!manage && <Button className="w-full !min-h-[50px] !font-semibold" onClick={() => setOpened("cash")}><Plus size={20} />{record}</Button>}
    {ledger ? <Ledger model={model} transfers={hash === "transfers"} /> :
      manage ? <Manage model={model} categories={hash === "categories"} /> : <>
        <h2 className="mt-[22px] text-lg font-semibold">{names[0]}</h2>
        {accounts.error ? <p role="alert">{t("money.accountsFailed")}</p> :
          accounts.isLoading || accounts.isPlaceholderData || accountScope !== "all" ? <p role="status">…</p> :
          !accounts.data?.items.length ? <Button variant="secondary" onClick={() => setEditor({ kind: "account" })}>
            <Plus size={18} />{t("money.newAccount")}</Button> :
          <AccountList items={accounts.data.items} complete={accounts.data.pagination.totalPages <= 1}
            onOpen={account => { model.transactionFilters.setSearch("");
              model.transactionFilters.setType("all");
              model.transactionFilters.setAccountId(account.id);
              switchTo("transactions"); }} />}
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
        <WindowRow title={t("money.totals")} onClick={() => switchTo("manage")}
          caption={t("money.totalsHint")} />
        {transfersRow}{categoriesRow}
        <WindowRow title={actions[2][1]} onClick={() => { close(); setEditor({ kind: "transfer" }); }} />
      </Window>)}
  </div>;
}
