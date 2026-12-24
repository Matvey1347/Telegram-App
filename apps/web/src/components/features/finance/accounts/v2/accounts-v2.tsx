"use client";

import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { DisplayMoneyAmount, DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import type { Account } from "@/lib/api";
import heroStyles from "@/components/features/operations/dashboard/v2/today-v2.module.css";
import { useFinanceAccountTotal } from "../../internal/finance-account-total";
import styles from "../../internal/v2/money-v2.module.css";

const balanceOf = (account: Account) =>
  account.displayBalance ?? { amount: String(account.balance ?? account.calculatedBalance ?? 0), currency: account.currency };

/** Each account's share of all positive balances; none while a rate is missing. */
function shares(accounts: Account[]) {
  const balances = accounts.map((account) => ({ id: account.id, ...balanceOf(account) }));
  if (balances.some((b) => b.rateUnavailable || b.currency !== balances[0]?.currency)) return new Map<string, number>();
  const total = balances.reduce((sum, b) => sum + Math.max(0, Number(b.amount)), 0);
  return new Map(balances.filter((b) => Number(b.amount) > 0).map((b) => [b.id, (Number(b.amount) / total) * 100]));
}

export type AccountActions = {
  onOpen: (accountId: string) => void;
  onEdit: (account: Account) => void;
  onArchive: (accountId: string) => void;
  onRestore: (accountId: string) => void;
};

export function TotalHeroV2({ ru }: { ru: boolean }) {
  const { total, amounts } = useFinanceAccountTotal("all");
  const label = ru ? "На всех счетах" : "On all accounts";
  return (
    <div className={`${heroStyles.hero} ${styles.still}`}>
      <span className={heroStyles.label}>{label}</span>
      <output aria-label={label} aria-busy={total.isPending} className={heroStyles.huge}>
        {total.data ? <DisplayMoneyAmounts amounts={amounts} compact={false} /> : "—"}
      </output>
    </div>
  );
}

/** "My" accounts first; the rest, empty and archived ones stay folded. */
export function AccountsV2({ ru, mine, all, archived, ...actions }: AccountActions & {
  ru: boolean;
  mine: Account[];
  all: Account[];
  archived: Account[];
}) {
  const share = shares(all);
  const main = mine.length ? mine : all;
  const empty = main.filter((account) => !Number(balanceOf(account).amount));
  const filled = empty.length > 1 && empty.length < main.length ? main.filter((account) => !empty.includes(account)) : main;
  const others = all.filter((account) => !main.some((item) => item.id === account.id));

  const format = new Intl.NumberFormat(ru ? "ru-RU" : "en-US", { maximumFractionDigits: 1 });

  const list = (accounts: Account[], isArchived = false) => accounts.map((account) => {
    const percent = isArchived ? undefined : share.get(account.id);
    const owner = mine.some((item) => item.id === account.id) ? null : account.assignedMember?.user.name;
    return (
      <div key={account.id} className={styles.line}>
        <button type="button" className={`${styles.tap} ${styles.account}`} onClick={() => actions.onOpen(account.id)}>
          <IconAvatar icon={account.iconPresentation} label={account.currency} size="md" />
          <span className="min-w-0 flex-1">
            <span className={styles.name}>
              <span className="min-w-0 wrap-anywhere">{account.name}</span>
              <span className="tabular-nums"><DisplayMoneyAmount money={balanceOf(account)} compact={false} /></span>
            </span>
            {owner && <span className={styles.caption}>{owner}</span>}
            {percent === undefined ? (
              !owner && <span className={styles.caption}>{account.currency}</span>
            ) : (
              <span className={styles.share}><i><i style={{ width: `${percent}%` }} /></i>{format.format(percent)}%</span>
            )}
          </span>
        </button>
        <CardActionsMenu label={`${ru ? "Действия" : "Actions for"} ${account.name}`} triggerClassName="nx-more">
          <CardMenuAction label={ru ? "Изменить" : "Edit"} icon={<Pencil size={16} />} onClick={() => actions.onEdit(account)} />
          <CardMenuAction
            label={isArchived ? (ru ? "Восстановить" : "Restore") : (ru ? "В архив" : "Archive")}
            icon={isArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            onClick={() => (isArchived ? actions.onRestore : actions.onArchive)(account.id)}
          />
        </CardActionsMenu>
      </div>
    );
  });
  const fold = (title: string, accounts: Account[], isArchived = false) => accounts.length > 0 && (
    <details className={styles.fold}>
      <summary>{title}: {accounts.length}</summary>
      {list(accounts, isArchived)}
    </details>
  );

  return (
    <section>
      <h2 className="text-[17px] font-[640]">{ru ? "Счета" : "Accounts"}</h2>
      {list(filled)}
      {!all.length && <p className="py-3 text-neutral-500">{ru ? "Счетов пока нет" : "No accounts yet"}</p>}
      {filled !== main && fold(ru ? "Пустые счета" : "Empty accounts", empty)}
      {fold(ru ? "Остальные счета" : "Other accounts", others)}
      {fold(ru ? "Счета в архиве" : "Archived accounts", archived, true)}
    </section>
  );
}
