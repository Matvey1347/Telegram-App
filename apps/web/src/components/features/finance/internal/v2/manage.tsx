import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Landmark, Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { accountsApi, type Account, type TransactionCategory, type Transfer } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { accountKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import type { AccountScope } from "../account-groups";
import { useAccountTotal } from "../finance-account-total";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { Amount, nativeBalance } from "./accounts";
import { dayLabel } from "./day-label";
import { Direction } from "./direction";
import { FilterChips } from "./filters";
import { Detail, Figures, Heading, Window, WindowRow } from "./window";
import styles from "./money.module.css";

type Props = { model: FinanceOverview; onClose: () => void };
const plus = <span className={styles.icon}><Plus size={20} /></span>;

function State({ query, empty }: { query: { error: unknown; isLoading: boolean }; empty: boolean }) {
  const { t } = useI18n();
  if (query.error) return <p role="alert">{t("money.listFailed")}</p>;
  if (query.isLoading) return <p role="status">…</p>;
  return empty ? <p className="py-3 text-[13px] text-neutral-500">{t("money.empty")}</p> : null;
}

/** Totals and the list of accounts by owner, archive included. */
export function AccountsWindow({ model: m, onClose, onOperations }: Props & { onOperations: (account: Account) => void }) {
  const { t } = useI18n();
  const [scope, setScope] = useState<AccountScope>("all");
  const [page, setPage] = useState({ page: 1, pageSize: 100 });
  const [chosen, choose] = useState<Account>();
  const { amounts, total, unavailable } = useAccountTotal(scope);
  const query = { ...page, scope };
  const accounts = useQuery({
    queryKey: accountKeys.accountPage(query, m.displayCurrency),
    queryFn: () => accountsApi.listPage({ ...query, displayCurrency: m.displayCurrency }),
    enabled: Boolean(m.displayCurrency),
    placeholderData: keepPreviousData,
  });
  const archived = scope === "archived";
  const names = [t("money.scopeAll"), t("money.scopeMine"), t("money.scopeSystem"), t("money.scopeArchived")];
  const title = t("money.totals");
  const balance = (item: Account) => item.displayBalance ?? nativeBalance(item);
  const value = (item: Account) => {
    const money = balance(item);
    return money ? <span className={"shrink-0 whitespace-nowrap" + (Number(money.amount) < 0 ? " text-rose-300" : "")}><Amount money={money} /></span> : undefined;
  };
  const rows = [...accounts.data?.items ?? []].sort((a, b) => Number(balance(b)?.amount ?? 0) - Number(balance(a)?.amount ?? 0));
  return <Window title={title} onClose={onClose}>
    <SegmentedControl ariaLabel={title} value={scope} onChange={next => { setScope(next); setPage({ ...page, page: 1 }); }}
      options={(["all", "mine", "system", "archived"] as const).map((id, i) => ({ value: id, label: names[i] }))} />
    <div className="h-2" />
    <Figures rows={[[t("money.total"), total.data ? amounts.map(money => <span className="block" key={money.currency}><Amount money={money} /></span>)
      : total.isError ? unavailable : "—"]]} />
    <State query={accounts} empty={!rows.length} />
    {rows.map(item => <WindowRow key={item.id} title={accountDisplayName(item)} value={value(item)} onClick={() => choose(item)}
      icon={item.iconPresentation ? <IconAvatar className="!size-10 !rounded-full" bordered={false} icon={item.iconPresentation} label={item.name} />
        : <span className={styles.icon}><Landmark size={19} strokeWidth={1.6} /></span>} />)}
    {accounts.data && <FinancePagination data={accounts.data.pagination} loading={accounts.isFetching} state={page} setState={setPage} />}
    {!archived && <div className="mt-3"><WindowRow icon={plus} title={t("money.createAccount")} onClick={() => m.setEditor({ kind: "account" })} /></div>}
    {chosen && <Detail title={accountDisplayName(chosen)} onClose={() => choose(undefined)}
      // The previous list stays on the screen while another one loads, so the account itself says where it is.
      remove={!chosen.isActive ? { label: t("money.restore"), onClick: () => m.restoreAccount.mutate(chosen.id) }
        : { label: t("money.archive"), onClick: () => m.archiveAccount.mutate(chosen.id) }}
      edit={{ caption: t("money.accountParts"), onClick: () => m.setEditor({ kind: "account", item: chosen }) }}>
      <Figures rows={[[t("money.balance"), value(chosen) ?? "—"]]} />
      <WindowRow title={t("money.accountOperations")} value={chosen.transactionStats?.count} onClick={() => onOperations(chosen)} />
    </Detail>}
  </Window>;
}

export function TransfersWindow({ model: m, onClose }: Props) {
  const i18n = useI18n();
  const { t } = i18n;
  const [chosen, choose] = useState<Transfer>();
  const { transfers } = m;
  const names = (item: Transfer) => `${item.fromAccount?.name} → ${item.toAccount?.name}`;
  const facts = (item: Transfer) => {
    const spent = item.displayWithdrawal ?? { currency: item.fromCurrency, amount: String(item.fromAmount) };
    return <span>{t("money.sent")} <Amount money={{ ...spent, amount: String(Math.abs(Number(spent.amount))) }} />
      {", "}{t("money.receivedLater")} <Amount money={item.displayReceipt ?? { currency: item.toCurrency, amount: String(item.toAmount) }} />
      {[dayLabel(item.date, i18n, m.timezone), item.description].filter(Boolean).map(fact => ", " + fact)}</span>;
  };
  return <Window title={t("money.transfers")} onClose={onClose}>
    <FilterChips model={m} transfers />
    <State query={transfers} empty={!transfers.data?.items.length} />
    {/* Rows of the previous page or period only hold the place until their own come. */}
    {transfers.data?.items.map(item => <WindowRow key={item.id} icon={<Direction kind="transfer" />} title={names(item)}
      caption={facts(item)} disabled={transfers.isPlaceholderData} onClick={() => choose(item)} />)}
    {transfers.data && <FinancePagination data={transfers.data.pagination} loading={transfers.isFetching}
      state={m.transferPage} setState={m.setTransferPage} />}
    <div className="mt-3"><WindowRow icon={plus} title={t("money.newTransfer")} onClick={() => m.setEditor({ kind: "transfer" })} /></div>
    {chosen && <Detail title={t("money.transfer")} onClose={() => choose(undefined)}
      remove={{ label: t("money.deleteTransfer"), onClick: () => m.setDeleting({ kind: "transfer", item: chosen }) }}
      edit={{ caption: t("money.transferParts"), onClick: () => m.setEditor({ kind: "transfer", item: chosen }) }}>
      <p className="py-2 text-center font-[640] wrap-anywhere">{names(chosen)}<span className={styles.caption + " justify-center"}>{facts(chosen)}</span></p>
    </Detail>}
  </Window>;
}

export function CategoriesWindow({ model: m, onClose }: Props) {
  const { t } = useI18n();
  const [chosen, choose] = useState<TransactionCategory>();
  const groups = [["expense", t("money.expenses"), t("money.addExpenseCategory")], ["income", t("money.incomes"), t("money.addIncomeCategory")]] as const;
  const edit = (item: TransactionCategory) => m.setEditor({ kind: "category", item });
  return <Window title={t("money.categories")} onClose={onClose}>
    {(m.currentCategories.error || m.currentCategories.isLoading) && <State query={m.currentCategories} empty={false} />}
    {groups.map(([type, title, add]) => {
      const items = (m.categories ?? []).filter(item => item.type === type);
      return <section key={type} aria-label={title}>
        <Heading>{title}</Heading>
        {!m.currentCategories.error && !m.currentCategories.isLoading && <State query={m.currentCategories} empty={!items.length} />}
        {items.map(item => <WindowRow key={item.id} title={item.name} onClick={() => item.isSystem ? edit(item) : choose(item)}
          icon={<IconAvatar className="!size-10 !rounded-full" bordered={false} label={item.name} icon={item.iconPresentation} />}
          value={item.isSystem ? <span className="text-[13px] font-medium">{t("money.system")}</span> : undefined} />)}
        <button type="button" className={styles.add} onClick={() => { m.setCategoryType(type); m.setEditor({ kind: "category" }); }}>{add}</button>
      </section>;
    })}
    {chosen && <Detail title={chosen.name} onClose={() => choose(undefined)}
      remove={{ label: t("money.deleteCategory"), onClick: () => m.setDeleting({ kind: "category", item: chosen }) }}
      edit={{ caption: t("money.categoryParts"), onClick: () => edit(chosen) }} />}
  </Window>;
}
