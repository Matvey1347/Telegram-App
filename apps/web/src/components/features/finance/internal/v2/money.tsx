import { Direction } from "./direction";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MoreVertical, Plus, SlidersHorizontal } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { AddButton, Button, PageHeader } from "@/components/ui/v2/primitives";
import { useI18n } from "@/providers/i18n-provider";
import type { Account } from "@/lib/api";
import type { FinanceOverview, InternalFinanceOverviewProps } from "../internal-finance-overview";
import { BalanceHero } from "./accounts";
import { FilterWindow } from "./filters";
import { Ledger } from "./ledger";
import { HowResult } from "./how-result";
import { Accounts, Categories, TransfersWindow } from "./manage";
import { Window, WindowRow } from "./window";
import styles from "./money.module.css";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}
const section = () => window.location.hash.slice(1) || "accounts";
const go = (id: string) => { window.location.hash = id; };
const TABS = ["accounts", "categories", "transactions"];
/** Windows with their own address and the tab an old link opens them over; inside the page it is `#tab/window`. */
const WINDOWS: Record<string, string> = { result: "accounts", transfers: "transactions" };

export function Money({ model, saleWindow }: { model: FinanceOverview } & InternalFinanceOverviewProps) {
  const { t } = useI18n();
  const hash = useSyncExternalStore(subscribe, section, () => "accounts");
  const previousHash = useRef(hash);
  const [opened, setOpened] = useState<"cash" | "more" | null>(null);
  const close = () => setOpened(null);
  const { setEditor, editor, deleting, setDeleting, saving } = model;
  const [first, second = first] = hash.split("/");
  const wanted = WINDOWS[first] ?? first;
  // An address the page no longer has (`#manage`, `#analytics`) opens the first tab.
  const tab = TABS.includes(wanted) ? wanted : TABS[0];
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
  const names = [t("money.accounts"), t("money.categories"), t("money.operations")];
  const actions = [
    ["income", t("money.income")], ["expense", t("money.expense")],
    ["transfer", t("money.betweenAccounts")],
  ] as const;
  const switchTo = (id: string) => {
    close();
    go(id);
  };
  const transfersRow = <WindowRow title={t("money.allTransfers")} onClick={() => show("transfers")} />;
  return <div className={styles.page}>
    <PageHeader title={title} action={ledger ? <>
      <AddButton label={t("common.add")} onClick={() => setOpened("cash")} />
      <button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog"
        aria-label={t("common.filters")} title={t("common.filters")} onClick={() => setOpened("more")}>
        <SlidersHorizontal size={20} aria-hidden />
      </button>
    </> : <button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog"
      aria-label={t("money.more")} onClick={() => setOpened("more")}><MoreVertical size={20} /></button>} />
    <SectionTabs label={title} tabs={TABS.map((id, i) => ({ id, label: names[i], active: id === tab, onSelect: () => switchTo(id) }))} />
    {tab === "accounts" && <BalanceHero scope={model.accountScope} />}
    {tab === "accounts" && <Button className="w-full !min-h-[50px] !font-semibold" onClick={() => setOpened("cash")}><Plus size={20} />{record}</Button>}
    {ledger ? <Ledger model={model} saleWindow={saleWindow} /> : tab === "categories" ? <Categories model={model} /> :
      <Accounts model={model} onOperations={openAccount} />}
    {opened === "cash" && <Window title={record} onClose={close}>
      {actions.map(([kind, label]) => <WindowRow key={kind} icon={<Direction kind={kind} />} title={label} onClick={() => {
        close();
        setEditor(kind === "transfer" ? { kind } : { kind: "transaction", type: kind });
      }} />)}
    </Window>}
    {opened === "more" && (ledger ? <FilterWindow model={model} onClose={close}>{transfersRow}</FilterWindow> :
      <Window title={title} onClose={close}>
        {transfersRow}
        <WindowRow title={t("money.how")} onClick={() => show("result")} />
        <div className="mt-3"><WindowRow title={actions[2][1]} onClick={() => { close(); setEditor({ kind: "transfer" }); }} /></div>
      </Window>)}
    {second === "transfers" && <TransfersWindow model={model} onClose={hide} />}
    {second === "result" && <HowResult onClose={hide} />}
  </div>;
}
