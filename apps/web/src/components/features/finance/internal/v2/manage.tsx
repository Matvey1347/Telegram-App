import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, SegmentedControl } from "@/components/ui/v2/primitives";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceOverview } from "../internal-finance-overview";
import { FinanceActionMenu } from "../finance-action-menu";
import { clientPage, FinancePagination } from "../finance-pagination";
import { Amount, BalanceHero, nativeBalance } from "./accounts";
import styles from "./money.module.css";

export function Manage({ model: m, categories }: { model: FinanceOverview; categories: boolean }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { can, currentCategories, categoryPage, setCategoryPage, accounts, accountScope, accountPage, setAccountPage } = m;
  const archived = accountScope === "archived";
  const query = categories ? currentCategories : accounts;
  const scopeNames = ru ? ["Все", "Мои", "Системные", "Архив"] : ["All", "Mine", "System", "Archived"];
  const title = categories ? (ru ? "Категории" : "Categories") : (ru ? "Счета и итоги" : "Accounts and totals");
  return <section className="space-y-3">
    <h2 className="text-xl font-semibold">{title}</h2>
    {categories ? <SegmentedControl ariaLabel={title} value={m.categoryType}
      options={[{ value: "expense", label: ru ? "Расход" : "Expense" }, { value: "income", label: ru ? "Доход" : "Income" }]}
      onChange={type => { m.setCategoryType(type); setCategoryPage({ ...categoryPage, page: 1 }); }} /> :
      <><SegmentedControl ariaLabel={title} value={accountScope}
        options={([ "all", "mine", "system", "archived" ] as const).map((value, i) => ({ value, label: scopeNames[i] }))}
        onChange={scope => { m.setAccountScope(scope); setAccountPage({ ...accountPage, page: 1 }); }} />
        <BalanceHero scope={accountScope} /></>}
    {(categories ? can.canManageCategories : !archived && can.canCreate) && <Button className="w-full" onClick={() => m.setEditor(categories ? { kind: "category" } : { kind: "account" })}>
      <Plus size={18} />{categories ? (ru ? "Новая категория" : "New category") : (ru ? "Новый счёт" : "New account")}
    </Button>}
    {query.error ? <p role="alert">{ru ? "Ошибка загрузки" : "Could not load list"}</p> :
      query.isLoading || query.isPlaceholderData ? <p role="status">…</p> :
      <div>{categories ? m.pagedCategories.map(item => <div key={item.id} className={styles.row}>
        <IconAvatar label={item.name} icon={item.iconPresentation} /><span className="flex-1">{item.name}</span>
        <FinanceActionMenu label={item.name} onEdit={can.canManageCategories ? () => m.setEditor({ kind: "category", item }) : undefined}
          onDelete={item.isSystem || !can.canManageCategories ? undefined : () => m.setDeleting({ kind: "category", item })} />
      </div>) : accounts.data?.items.map(item => {
        const money = item.displayBalance ?? nativeBalance(item);
        return <div key={item.id} className={styles.row}>
          <IconAvatar label={item.name} icon={item.iconPresentation} />
          <span className="flex-1">{accountDisplayName(item)}
            <small className={styles.caption}>{item.transactionStats?.count ?? 0} {ru ? "операций" : "transactions"}</small></span>
          {money && <span><Amount money={money} /></span>}
          <FinanceActionMenu label={item.name} onEdit={can.canEdit ? () => m.setEditor({ kind: "account", item }) : undefined}
            onDelete={can.canEdit ? () => (archived ? m.restoreAccount : m.archiveAccount).mutate(item.id) : undefined}
            destructiveActionIcon={archived ? ArchiveRestore : Archive} destructive={false}
            destructiveActionLabel={archived ? (ru ? "Восстановить" : "Restore") : (ru ? "В архив" : "Archive")} />
        </div>;
      })}
      {!(categories ? m.pagedCategories.length : accounts.data?.items.length) && <p>{ru ? "Пока пусто" : "No results"}</p>}</div>}
    {categories ? <FinancePagination state={categoryPage} setState={setCategoryPage} loading={query.isFetching}
      data={clientPage(currentCategories.data?.length ?? 0, categoryPage)} /> :
      accounts.data && <FinancePagination state={accountPage} setState={setAccountPage} loading={query.isFetching}
        data={accounts.data.pagination} />}
  </section>;
}
