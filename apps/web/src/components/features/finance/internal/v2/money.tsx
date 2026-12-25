import { Direction } from "./direction";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MoreVertical, Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useI18n } from "@/providers/i18n-provider";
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
  const { t } = useI18n();
  const hash = useSyncExternalStore(subscribe, section, () => "accounts");
  const previousHash = useRef(hash);
  const [opened, setOpened] = useState<"cash" | "more" | null>(null);
  const close = () => setOpened(null);
  const { accounts, setEditor, editor, deleting, setDeleting, saving, accountPage, setAccountPage } = model;
  const [first, second = first] = hash.split("/");
  const tab = (WINDOWS[first] ?? first) === "transactions" ? "transactions" : "accounts";
  const ledger = tab === "transactions";
  const show = (id: string) => switchTo(`${tab}/${id}`);
  // Closing a window is not a step to come back to.
  const hide = () => {
    if (editor) { if (!saving) setEditor(null); return; }
    if (deleting) return setDeleting(null);
    window.location.replace("#" + tab);
  };
  useEffect(() => {
    const onHashChange = () => {
      const current = section();
      const previousWindow = previousHash.current.split("/").at(-1) ?? "";
      if (previousHash.current !== current && previousWindow in WINDOWS) {
        if (editor && saving) {
          window.history.replaceState(window.history.state, "", "#" + previousHash.current);
          return;
        }
        if (editor) setEditor(null);
        if (deleting) setDeleting(null);
      }
      previousHash.current = current;
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [setEditor, setDeleting, editor, deleting, saving]);
  const openAccount = (account: Account) => {
    model.transactionFilters.setSearch("");
    model.transactionFilters.setType("all");
    model.transactionFilters.setCategoryId("");
    model.transactionFilters.setAccountId(account.id);
    switchTo("transactions");
  };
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
  const transfersRow = <WindowRow title={t("money.allTransfers")} onClick={() => show("transfers")} />;
  const categoriesRow = <WindowRow title={t("money.categories")} onClick={() => show("categories")} />;
  return <div className={styles.page}>
    <PageHeader title={title} action={<button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog"
      aria-label={t("money.more")} onClick={() => setOpened("more")}><MoreVertical size={20} /></button>} />
    <SectionTabs label={title} tabs={[
      { id: "accounts", label: names[0], active: !ledger, onSelect: () => switchTo("accounts") },
      { id: "transactions", label: names[1], active: ledger, onSelect: () => switchTo("transactions") },
      { id: "analytics", label: names[2], active: false, href: "/analytics" },
    ]} />
    {!ledger && <BalanceHero scope="all" />}
    <Button className="w-full !min-h-[50px] !font-semibold" onClick={() => setOpened("cash")}><Plus size={20} />{record}</Button>
    {ledger ? <Ledger model={model} /> : <>
        <h2 className="mt-[22px] text-lg font-semibold">{names[0]}</h2>
        {accounts.error ? <p role="alert">{t("money.accountsFailed")}</p> :
          accounts.isLoading || accounts.isPlaceholderData ? <p role="status">…</p> :
          !accounts.data?.items.length ? <Button variant="secondary" onClick={() => setEditor({ kind: "account" })}>
            <Plus size={18} />{t("money.newAccount")}</Button> :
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
        <WindowRow title={t("money.totals")} onClick={() => show("manage")}
          caption={t("money.totalsHint")} />
        {transfersRow}{categoriesRow}
        <WindowRow title={t("money.how")} onClick={() => show("result")} />
        <div className="mt-3"><WindowRow title={actions[2][1]} onClick={() => { close(); setEditor({ kind: "transfer" }); }} /></div>
      </Window>)}
    {second === "manage" && <AccountsWindow model={model} onClose={hide} onOperations={openAccount} />}
    {second === "transfers" && <TransfersWindow model={model} onClose={hide} />}
    {second === "categories" && <CategoriesWindow model={model} onClose={hide} />}
    {second === "result" && <HowResult onClose={hide} />}
  </div>;
}
