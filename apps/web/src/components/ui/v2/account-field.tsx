"use client";

import type { ReactNode } from "react";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { entityOptionIcon } from "../option-icon";
import { Select } from "./select";
import { StepField } from "./step-parts";

export function AccountField({ label, accounts, value, invalid, hint, children, onChange, meta }: {
  label: string; accounts: Account[]; value: string; invalid?: boolean; hint?: ReactNode; children?: ReactNode;
  onChange: (id: string) => void; meta?: (account: Account) => string | undefined;
}) {
  return <StepField label={label} plain invalid={invalid} hint={hint}>
    <Select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      {children}
      {accounts.map(account => <option key={account.id} value={account.id} {...entityOptionIcon(account)}
        data-option-meta={meta?.(account)}>{`${accountDisplayName(account)} (${currencyLabel(account.currency)})`}</option>)}
    </Select>
  </StepField>;
}
