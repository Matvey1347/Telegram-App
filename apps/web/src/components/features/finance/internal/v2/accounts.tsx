import { useState } from "react";
import { Landmark } from "lucide-react";
import { currencyPresentation, type DisplayMoney } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAccountTotal } from "../finance-account-total";
import type { AccountScope } from "../account-groups";
import styles from "./money.module.css";

export function nativeBalance(account: Account): DisplayMoney | undefined {
  const balance = account.balance ?? account.calculatedBalance;
  return balance == null ? undefined : { currency: account.currency, amount: String(balance) };
}

export function Amount({ money }: { money: DisplayMoney }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const shown = toDisplayMoney(money.amount, money.currency, useFinanceDisplay().rates);
  const number = shown.amount.toLocaleString(ru ? "ru" : "en", { maximumFractionDigits: 2 });
  return <>{number} {currencyPresentation(shown.currency).symbol}
    {(shown.rateUnavailable || money.rateUnavailable) && <small> · {ru ? "Курс недоступен" : "Rate unavailable"}</small>}
  </>;
}

export function BalanceHero({ scope }: { scope: AccountScope }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { amounts, total, unavailable } = useAccountTotal(scope);
  const names = ru
    ? { all: "На всех счетах", mine: "На моих счетах", system: "На системных счетах", archived: "В архиве" }
    : { all: "On all accounts", mine: "On my accounts", system: "On system accounts", archived: "Archived" };
  return <div className={styles.hero}>
    <span className="text-[15px] text-neutral-300">{names[scope]}</span>
    <output aria-busy={total.isPending} className="block text-4xl leading-[1.2] font-bold tracking-[-.04em] wrap-anywhere lg:text-[44px]">
      {total.data ? amounts.map(m => <span className="block" key={m.currency}><Amount money={m} /></span>)
        : total.isError ? unavailable : "—"}
    </output>
  </div>;
}

export function AccountList({ items, complete, onOpen }: {
  items: Account[]; complete: boolean; onOpen: (account: Account) => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [expanded, expand] = useState(false);
  const [empty, showEmpty] = useState(false);
  const rows = items.map(account => {
    const money = account.displayBalance ?? nativeBalance(account);
    return { account, money, value: money ? Number(money.amount) : null };
  }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const comparable = complete && rows.every(({ money }) =>
    money && !money.rateUnavailable && money.currency === rows[0].money?.currency);
  const positive = comparable ? rows.reduce((sum, row) => sum + Math.max(row.value ?? 0, 0), 0) : 0;
  const zeros = rows.filter(row => row.value === 0);
  const foldZeros = zeros.length > 1 && zeros.length < rows.length;
  const visible = foldZeros && !empty ? rows.filter(row => row.value !== 0) : rows;
  return <>
    {visible.slice(0, expanded ? undefined : 8).map(({ account, money, value }) => {
      const percent = positive && value != null && value > 0 ? 100 * value / positive : 0;
      return <button type="button" className={styles.row} key={account.id} onClick={() => onOpen(account)}>
        {account.iconPresentation ? <IconAvatar icon={account.iconPresentation} label={account.name} /> :
          <span className={styles.icon}><Landmark size={19} strokeWidth={1.6} /></span>}
        <span className="min-w-0 flex-1">
          <span className="flex justify-between gap-3 wrap-anywhere">
            <span>{accountDisplayName(account)}</span>
            {money && <span className={value != null && value < 0 ? "text-rose-300" : ""}><Amount money={money} /></span>}
          </span>
          <span className={styles.caption}>
            {percent ? <>
              <span className="h-1.5 flex-1 rounded-full bg-neutral-800">
                <span className="block h-full rounded-full bg-blue-500" style={{ width: percent + "%" }} />
              </span>
              <span className="min-w-13 text-right">{percent.toLocaleString(ru ? "ru" : "en", { maximumFractionDigits: 1 })}%</span>
            </> : account.currency}
          </span>
        </span>
      </button>;
    })}
    {visible.length > 8 && <button className={styles.row} aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {expanded ? (ru ? "Свернуть" : "Collapse") : (ru ? "Показать ещё " : "Show more ") + (visible.length - 8)}
    </button>}
    {foldZeros && <button className={styles.row} aria-expanded={empty} onClick={() => { showEmpty(!empty); expand(true); }}>
      {ru ? "Пустые счета" : "Empty accounts"} · {zeros.length}
    </button>}
  </>;
}
