import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Landmark, Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { accountsApi, type Account, type TransactionCategory, type Transfer } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { accountKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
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
  const ru = useOptionalI18n()?.locale === "ru";
  if (query.error) return <p role="alert">{ru ? "Ошибка загрузки" : "Could not load list"}</p>;
  if (query.isLoading) return <p role="status">…</p>;
  return empty ? <p className="py-3 text-[13px] text-neutral-500">{ru ? "Пока пусто" : "Nothing here yet"}</p> : null;
}

/** Totals and the list of accounts by owner, archive included. */
export function AccountsWindow({ model: m, onClose, onOperations }: Props & { onOperations: (account: Account) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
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
  const names = ru ? ["Все", "Мои", "Системные", "Архив"] : ["All", "Mine", "System", "Archived"];
  const title = ru ? "Счета и итоги" : "Accounts and totals";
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
    <Figures rows={[[ru ? "Общий итог" : "Total", total.data ? amounts.map(money => <span className="block" key={money.currency}><Amount money={money} /></span>)
      : total.isError ? unavailable : "—"]]} />
    <State query={accounts} empty={!rows.length} />
    {rows.map(item => <WindowRow key={item.id} title={accountDisplayName(item)} value={value(item)} onClick={() => choose(item)}
      icon={item.iconPresentation ? <IconAvatar className="!size-10 !rounded-full" bordered={false} icon={item.iconPresentation} label={item.name} />
        : <span className={styles.icon}><Landmark size={19} strokeWidth={1.6} /></span>} />)}
    {accounts.data && <FinancePagination data={accounts.data.pagination} loading={accounts.isFetching} state={page} setState={setPage} />}
    {!archived && <div className="mt-3"><WindowRow icon={plus} title={ru ? "Создать счёт" : "New account"} onClick={() => m.setEditor({ kind: "account" })} /></div>}
    {chosen && <Detail title={accountDisplayName(chosen)} onClose={() => choose(undefined)}
      remove={archived ? { label: ru ? "Восстановить из архива" : "Restore from archive", onClick: () => m.restoreAccount.mutate(chosen.id) }
        : { label: ru ? "Архивировать" : "Archive", onClick: () => m.archiveAccount.mutate(chosen.id) }}
      edit={{ caption: ru ? "название, участник, значок" : "name, owner, icon", onClick: () => m.setEditor({ kind: "account", item: chosen }) }}>
      <Figures rows={[[ru ? "На счёте" : "Balance", value(chosen) ?? "—"]]} />
      <WindowRow title={ru ? "Операции счёта" : "Account operations"} value={chosen.transactionStats?.count} onClick={() => onOperations(chosen)} />
    </Detail>}
  </Window>;
}

export function TransfersWindow({ model: m, onClose }: Props) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [chosen, choose] = useState<Transfer>();
  const { transfers } = m;
  const names = (item: Transfer) => `${item.fromAccount?.name} → ${item.toAccount?.name}`;
  const facts = (item: Transfer) => {
    const spent = item.displayWithdrawal ?? { currency: item.fromCurrency, amount: String(item.fromAmount) };
    return <span>{ru ? "ушло " : "sent "}<Amount money={{ ...spent, amount: String(Math.abs(Number(spent.amount))) }} />
      {ru ? ", пришло " : ", received "}<Amount money={item.displayReceipt ?? { currency: item.toCurrency, amount: String(item.toAmount) }} />
      {[dayLabel(item.date, ru, m.timezone), item.description].filter(Boolean).map(fact => ", " + fact)}</span>;
  };
  return <Window title={ru ? "Переводы между счетами" : "Transfers between accounts"} onClose={onClose}>
    <FilterChips model={m} transfers />
    <State query={transfers} empty={!transfers.data?.items.length} />
    {transfers.data?.items.map(item => <WindowRow key={item.id} icon={<Direction kind="transfer" />} title={names(item)}
      caption={facts(item)} onClick={() => choose(item)} />)}
    {transfers.data && <FinancePagination data={transfers.data.pagination} loading={transfers.isFetching}
      state={m.transferPage} setState={m.setTransferPage} />}
    <div className="mt-3"><WindowRow icon={plus} title={ru ? "Новый перевод" : "New transfer"} onClick={() => m.setEditor({ kind: "transfer" })} /></div>
    {chosen && <Detail title={ru ? "Перевод" : "Transfer"} onClose={() => choose(undefined)}
      remove={{ label: ru ? "Удалить перевод" : "Delete transfer", onClick: () => m.setDeleting({ kind: "transfer", item: chosen }) }}
      edit={{ caption: ru ? "сумма, счета, дата" : "amounts, accounts, date", onClick: () => m.setEditor({ kind: "transfer", item: chosen }) }}>
      <p className="py-2 text-center font-[640] wrap-anywhere">{names(chosen)}<span className={styles.caption + " justify-center"}>{facts(chosen)}</span></p>
    </Detail>}
  </Window>;
}

export function CategoriesWindow({ model: m, onClose }: Props) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [chosen, choose] = useState<TransactionCategory>();
  const groups = ru ? [["expense", "Расходы", "+ Категория расходов"], ["income", "Доходы", "+ Категория доходов"]] as const
    : [["expense", "Expenses", "+ Expense category"], ["income", "Income", "+ Income category"]] as const;
  const edit = (item: TransactionCategory) => m.setEditor({ kind: "category", item });
  return <Window title={ru ? "Категории" : "Categories"} onClose={onClose}>
    {groups.map(([type, title, add]) => {
      const items = (m.categories ?? []).filter(item => item.type === type);
      return <section key={type} aria-label={title}>
        <Heading>{title}</Heading>
        <State query={m.currentCategories} empty={!items.length} />
        {items.map(item => <WindowRow key={item.id} title={item.name} onClick={() => item.isSystem ? edit(item) : choose(item)}
          icon={<IconAvatar className="!size-10 !rounded-full" bordered={false} label={item.name} icon={item.iconPresentation} />}
          value={item.isSystem ? <span className="text-[13px] font-medium">{ru ? "системная" : "system"}</span> : undefined} />)}
        <button type="button" className={styles.add} onClick={() => { m.setCategoryType(type); m.setEditor({ kind: "category" }); }}>{add}</button>
      </section>;
    })}
    {chosen && <Detail title={chosen.name} onClose={() => choose(undefined)}
      remove={{ label: ru ? "Удалить категорию" : "Delete category", onClick: () => m.setDeleting({ kind: "category", item: chosen }) }}
      edit={{ caption: ru ? "название, значок, тип" : "name, icon, type", onClick: () => edit(chosen) }} />}
  </Window>;
}
