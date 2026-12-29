import { useState } from "react";
import { Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { AddButton, SegmentedControl } from "@/components/ui/v2/primitives";
import type { Account, TransactionCategory, Transfer } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { useI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinancePagination } from "../finance-pagination";
import { AccountList, Amount, nativeBalance } from "./accounts";
import { dayLabel } from "./day-label";
import { Direction } from "./direction";
import { FilterChips } from "./filters";
import { categoryName } from "./names";
import { Detail, EntityIcon, Figures, Window, WindowRow } from "./window";
import styles from "./money.module.css";

type Props = { model: FinanceOverview; onClose: () => void };
const plus = <span className={styles.icon}><Plus /></span>;

function State({ query, empty }: { query: { error: unknown; isLoading: boolean }; empty: boolean }) {
  const { t } = useI18n();
  if (query.error) return <p role="alert">{t("money.listFailed")}</p>;
  if (query.isLoading) return <p role="status">…</p>;
  return empty ? <p className="py-3 text-[13px] text-neutral-500">{t("money.empty")}</p> : null;
}

/** The accounts of the chosen owner or the archive; the balance above follows the same choice. */
export function Accounts({ model: m, onOperations }: { model: FinanceOverview; onOperations: (account: Account) => void }) {
  const { t } = useI18n();
  const [chosen, choose] = useState<Account>();
  const { accounts, accountScope: scope } = m;
  // The accounts of the previous choice never stand under the name and the total of the next one.
  const loading = accounts.isLoading || accounts.isPlaceholderData;
  const items = loading ? [] : accounts.data?.items ?? [];
  const names = [t("money.scopeAll"), t("money.scopeMine"), t("money.scopeSystem"), t("money.scopeArchived")];
  const balance = chosen && (chosen.displayBalance ?? nativeBalance(chosen));
  return <>
    <div className="mt-4 mb-1"><SegmentedControl ariaLabel={t("money.accounts")} value={scope}
      onChange={next => { m.setAccountScope(next); m.setAccountPage(page => ({ ...page, page: 1 })); }}
      options={(["all", "mine", "system", "archived"] as const).map((id, i) => ({ value: id, label: names[i] }))} /></div>
    <State query={{ error: accounts.error, isLoading: loading }} empty={!items.length} />
    <AccountList key={scope} items={items} complete={(accounts.data?.pagination.totalPages ?? 1) <= 1} onOpen={choose} />
    {accounts.data && <FinancePagination data={accounts.data.pagination} loading={accounts.isFetching} state={m.accountPage} setState={m.setAccountPage} />}
    {chosen && <Detail title={accountDisplayName(chosen)} onClose={() => choose(undefined)}
      remove={!m.can.canEdit ? undefined : !chosen.isActive ? { label: t("money.restore"), onClick: () => m.restoreAccount.mutate(chosen.id) }
        : { label: t("money.archive"), onClick: () => m.archiveAccount.mutate(chosen.id) }}
      edit={m.can.canEdit ? { caption: t("money.accountParts"), onClick: () => m.setEditor({ kind: "account", item: chosen }) } : undefined}>
      <Figures rows={[[t("money.balance"), balance ? <span className={Number(balance.amount) < 0 ? "text-rose-300" : ""}><Amount money={balance} /></span> : "—"]]} />
      <WindowRow title={t("money.accountOperations")} value={chosen.transactionStats?.count} onClick={() => onOperations(chosen)} />
    </Detail>}
  </>;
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
    {m.can.canCreate && <div className="mt-3"><WindowRow icon={plus} title={t("money.newTransfer")} onClick={() => m.setEditor({ kind: "transfer" })} /></div>}
    {chosen && <Detail title={t("money.transfer")} onClose={() => choose(undefined)}
      remove={m.can.canDelete ? { label: t("money.deleteTransfer"), onClick: () => m.setDeleting({ kind: "transfer", item: chosen }) } : undefined}
      edit={m.can.canEdit ? { caption: t("money.transferParts"), onClick: () => m.setEditor({ kind: "transfer", item: chosen }) } : undefined}>
      <p className="py-2 text-center font-[640] wrap-anywhere">{names(chosen)}<span className={styles.caption + " justify-center"}>{facts(chosen)}</span></p>
    </Detail>}
  </Window>;
}

export function Categories({ model: m }: { model: FinanceOverview }) {
  const { t } = useI18n();
  const [chosen, choose] = useState<TransactionCategory>();
  const { categoryType: type, setCategoryType: select } = m;
  const groups = [["expense", t("money.expenses")], ["income", t("money.incomes")]] as const;
  const items = (m.categories ?? []).filter(item => item.type === type);
  const manages = m.can.canManageCategories;
  const edit = (item: TransactionCategory) => m.setEditor({ kind: "category", item });
  return <>
    <section aria-label={type === "expense" ? t("money.expenses") : t("money.incomes")}>
      <SectionTabs label={t("money.categories")} tabs={groups.map(([id, label]) => ({
        id, label, active: id === type, onSelect: () => select(id),
      }))} action={manages && <AddButton label={t("common.add")} onClick={() => {
        m.setEditor({ kind: "category" });
      }} />} />
      <State query={m.currentCategories} empty={!items.length} />
      {items.map(item => <WindowRow key={item.id} title={categoryName(item, t)} onClick={manages ? () => item.isSystem ? edit(item) : choose(item) : undefined}
        icon={<EntityIcon label={categoryName(item, t)} icon={item.iconPresentation} />}
        value={item.isSystem ? <span className="rounded-full border border-neutral-600 px-2 py-0.5 text-xs font-medium">{t("money.system")}</span> : undefined} />)}
    </section>
    {chosen && <Detail title={chosen.name} onClose={() => choose(undefined)}
      remove={{ label: t("money.deleteCategory"), onClick: () => m.setDeleting({ kind: "category", item: chosen }) }}
      edit={{ caption: t("money.categoryParts"), onClick: () => edit(chosen) }} />}
  </>;
}
