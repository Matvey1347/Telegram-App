"use client";

import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { entityOptionIcon } from "@/components/ui/option-icon";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { Select } from "@/components/ui/v2/primitives";
import { Chip, StepField, StepGroup } from "@/components/ui/v2/step-parts";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { useDealText } from "../../use-deal-text";
import type { PaymentDraft } from "../ad-sales-sale-detail-editors";

/** More accounts than this are a list, not a wall of chips. */
const CHIPS = 6;

/** The fields of a payment, new or recorded: the same draft as the classic PaymentEditor. */
export function PaymentFields({ payment, accounts, timezone, onChange }: {
  payment: PaymentDraft; accounts: Account[]; timezone: string; onChange: (patch: Partial<PaymentDraft>) => void;
}) {
  const { t, locale } = useDealText();
  const shown = accounts.filter((account) => account.isActive || account.id === payment.accountId);
  const mixed = new Set(shown.map((account) => account.currency)).size > 1;
  const name = (account: Account) => mixed ? `${accountDisplayName(account)} (${currencyLabel(account.currency, locale)})` : accountDisplayName(account);
  const choose = (id: string) => onChange({ accountId: id, currency: accounts.find((account) => account.id === id)?.currency ?? payment.currency });
  return <>
    <StepField big label={t("dealCard.payment.amount")}>
      <CurrencyAmountInput aria-label={t("dealCard.payment.amountIn", { currency: currencyLabel(payment.currency, locale) })} value={payment.amount}
        inputMode="decimal" currency={currencyLabel(payment.currency, locale)} onChange={(event) => onChange({ amount: event.target.value })} />
    </StepField>
    {shown.length > 0 && <StepGroup title={t("dealCard.pay.toAccount")}>
      {shown.length > CHIPS
        ? <StepField label={t("dealCard.payment.account")} plain>
          <Select aria-label={t("dealCard.payment.account")} value={payment.accountId} onChange={(event) => choose(event.target.value)}>
            {!payment.accountId && <option value="">{t("dealCard.payment.selectAccount")}</option>}
            {shown.map((account) => <option key={account.id} value={account.id} {...entityOptionIcon(account)}>{name(account)}</option>)}
          </Select>
        </StepField>
        : <div className="nx-chips">{shown.map((account) =>
          <Chip key={account.id} on={account.id === payment.accountId} onClick={() => choose(account.id)}>{name(account)}</Chip>)}</div>}
    </StepGroup>}
    <StepGroup title={t("dealCard.pay.when")} hint={t("dealCard.finance.timeHint", { timezone })}>
      <StepField label={t("dealCard.payment.date")} plain>
        <DateInput aria-label={t("dealCard.payment.date")} triggerLabel={t("dealCard.placement.pickDate", { label: t("dealCard.payment.date") })}
          value={payment.paidDate} onChange={(event) => onChange({ paidDate: event.target.value })} />
      </StepField>
      <StepField label={t("dealCard.payment.time")}>
        <TimeInput aria-label={t("dealCard.payment.time")} placeholder={t("dealCard.placement.timePlaceholder")}
          value={payment.paidTime} onChange={(event) => onChange({ paidTime: event.target.value })} />
      </StepField>
      <StepField label={t("dealCard.payment.notes")}>
        <input value={payment.notes} onChange={(event) => onChange({ notes: event.target.value })} />
      </StepField>
    </StepGroup>
  </>;
}
