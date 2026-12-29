"use client";

import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { StepField } from "@/components/ui/v2/step-parts";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { IconPicker } from "@/components/icons/icon-picker";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import type { Account, ResolvedEmoji, TransactionCategory, TransactionType, Transfer } from "@/lib/api";
import { CurrencySelect, DateInput, FormField, Input, Modal, Select } from "@/components/ui/primitives";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { entityOptionIcon } from "@/components/ui/option-icon";
import { ModalActions } from "./finance-modal-actions";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import { uiCopy } from "@/lib/ui-i18n";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { useUiText } from "@/i18n/ui-text";

export const localDate = (value?: string) => {
  const date = value ? new Date(value) : new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export type AccountFormValues = { name: string; currency: string; initialBalance: number; iconId?: string | null; assignedMemberId?: string | null };

export function AccountModal({ open, initial, currencies, onClose, onSubmit, saving = false, v2 = false }: { open: boolean; initial?: Account; currencies: string[]; onClose: () => void; onSubmit: (value: AccountFormValues) => void; saving?: boolean; v2?: boolean }) {
  const i18n = useOptionalI18n();
  const label = (key: TranslationKey, fallback: string) => i18n?.t(key) ?? fallback;
  const displayCurrency = useFinanceValuationCurrency();
  const startCurrency = displayCurrency && currencies.includes(displayCurrency) ? displayCurrency : currencies[0] || "USD";
  const defaults = initial ? { name: initial.name, currency: initial.currency, initialBalance: Number(initial.initialBalance), iconId: initial.iconId, assignedMemberId: initial.assignedMemberId } : { name: "", currency: startCurrency, initialBalance: 0, iconId: null, assignedMemberId: null };
  const formId = useId();
  const [iconPending, setIconPending] = useState(false);
  const { register, handleSubmit, reset, watch, setValue, formState: { errors, isDirty } } = useForm<AccountFormValues>({ defaultValues: defaults });
  useEffect(() => { if (open && !isDirty) reset(defaults); }, [open, initial, currencies, startCurrency, isDirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const iconId = watch("iconId") ?? null;
  const picker = { iconId, icon: iconId && iconId === initial?.iconId ? initial.iconPresentation : null, onChange: (iconId: string | null) => setValue("iconId", iconId), onPendingChange: setIconPending };
  const name = register("name", { required: true });
  const nameError = errors.name ? label("money.formRequired", "Required field") : undefined;
  return <Modal open={open} onClose={onClose} title={initial ? label("money.formEditAccount", "Edit account") : label("money.formCreateAccount", "Create account")} titleIcon={featureModalIcon("account")} size="xs" loading={saving} footer={<ModalActions formId={formId} onClose={onClose} saving={saving} disabled={iconPending} />}><form id={formId} className="space-y-3" onSubmit={(event) => { if (iconPending) event.preventDefault(); else void handleSubmit(onSubmit)(event); }}>
    {v2 ? <IconNameField label={label("money.formName", "Name")} picker={picker} input={{ ...name, required: true }} error={nameError} /> : <>
      <IconPicker {...picker} />
      <FormField label={label("money.formName", "Name")} required error={nameError}><Input {...name} /></FormField>
    </>}
    <FormField label={label("moneyForm.member", "Member")}><MemberSelect value={watch("assignedMemberId")} onChange={(value) => setValue("assignedMemberId", value || null)} defaultToCurrent={!initial} unassignedLabel={label("money.formUnassigned", "Unassigned")} /></FormField>
    <FormField label={label("money.formCurrency", "Currency")}><CurrencySelect value={watch("currency")} currencies={currencies} onChange={(value) => setValue("currency", value)} emptyLabel={i18n ? uiCopy(i18n.locale).noOptions : undefined} /></FormField>
    <FormField label={initial ? label("money.formAddInvestment", "Add opening investment") : label("money.openingInvestment", "Opening investment")}>
      <CurrencyAmountInput
        type="number"
        min="0"
        step="0.01"
        currency={watch("currency")}
        {...register("initialBalance", { valueAsNumber: true })}
      />
    </FormField>
    {initial ? (
      <p className="-mt-2 text-xs text-neutral-500">
        {label("money.formInvestmentNote", "Adds an auditable income transaction to this account.")}
      </p>
    ) : null}
  </form></Modal>;
}

export type CategoryFormValues = { name: string; type: TransactionType; iconId?: string | null };
export function CategoryModal({ open, initial, initialType, onClose, onSubmit, saving = false, v2 = false }: { open: boolean; initial?: TransactionCategory; initialType: TransactionType; onClose: () => void; onSubmit: (value: CategoryFormValues) => void; saving?: boolean; v2?: boolean }) {
  const [iconPending, setIconPending] = useState(false);
  const i18n = useOptionalI18n();
  const label = (key: TranslationKey, fallback: string) => i18n?.t(key) ?? fallback;
  const defaults = { name: initial?.name || "", type: initial?.type || initialType, iconId: initial?.iconId };
  const formId = useId();
  const { register, handleSubmit, reset, watch, setValue } = useForm<CategoryFormValues>({ defaultValues: defaults });
  useEffect(() => { if (open) reset(defaults); }, [open, initial, initialType]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) setIconPending(false); }, [open]);
  const iconId = watch("iconId") ?? null;
  const picker = { iconId, icon: iconId && iconId === initial?.iconId ? initial.iconPresentation as ResolvedEmoji | null : null, onChange: (iconId: string | null) => setValue("iconId", iconId), onPendingChange: setIconPending, disabled: iconPending };
  const name = initial?.isSystem ? undefined : register("name", { required: true });
  const typeLabel = label("money.formType", "Type");
  const typeSelect = initial ? null : (
    <Select {...register("type")} value={watch("type")} aria-label={v2 ? typeLabel : undefined}>
      <option value="expense">{label("money.expense", "Expense")}</option>
      <option value="income">{label("money.income", "Income")}</option>
    </Select>
  );
  return <Modal open={open} onClose={onClose} title={initial ? label("money.formEditCategory", "Edit category") : label("money.formCreateCategory", "Create category")} titleIcon={featureModalIcon("category")} size="xs" loading={saving} footer={<ModalActions formId={formId} onClose={onClose} saving={saving} disabled={iconPending} />}><form id={formId} className="space-y-3" onSubmit={(event) => { if (iconPending) event.preventDefault(); else void handleSubmit(onSubmit)(event); }}>
    {v2 && name ? <IconNameField label={label("money.formName", "Name")} picker={picker} input={{ ...name, required: true }} /> : <>
      <IconPicker {...picker} />
      {name && <FormField label={label("money.formName", "Name")} required><Input {...name} /></FormField>}
    </>}
    {typeSelect && (v2
      ? <StepField label={typeLabel} plain>{typeSelect}</StepField>
      : <FormField label={typeLabel}>{typeSelect}</FormField>)}
  </form></Modal>;
}

export type TransferFormValues = { fromAccountId: string; toAccountId: string; fromAmount: number; toAmount: number; date: string; description?: string };
export function TransferModal({ open, initial, accounts, onClose, onSubmit, saving = false }: { open: boolean; initial?: Transfer; accounts: Account[]; onClose: () => void; onSubmit: (value: TransferFormValues) => void; saving?: boolean }) {
  const tx = useUiText();
  const accountOptions = mergeTransferAccounts(accounts, initial);
  const defaults: TransferFormValues = initial ? { fromAccountId: initial.fromAccountId, toAccountId: initial.toAccountId, fromAmount: Number(initial.fromAmount), toAmount: Number(initial.toAmount), date: localDate(initial.date), description: initial.description || "" } : { fromAccountId: "", toAccountId: "", fromAmount: 0, toAmount: 0, date: localDate(), description: "" };
  const formId = useId();
  const { register, handleSubmit, reset, watch, setValue } = useForm<TransferFormValues>({ defaultValues: defaults });
  useEffect(() => { if (open) reset(defaults); }, [open, initial, accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Modal open={open} onClose={onClose} title={initial ? tx("Edit transfer") : tx("Create transfer")} size="xs" loading={saving} footer={<ModalActions formId={formId} onClose={onClose} saving={saving} />}><form id={formId} className="space-y-3" onSubmit={handleSubmit(onSubmit)}>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]" data-testid="transfer-from-row"><FormField label={tx("From")} required><Select {...register("fromAccountId", { required: true })} value={watch("fromAccountId")} onChange={(event) => setValue("fromAccountId", event.target.value, { shouldDirty: true, shouldValidate: true })}><option value="">{tx("Select")}</option>{accountOptions.map((account) => <option key={account.id} value={account.id} {...entityOptionIcon(account)}>{accountDisplayName(account)}</option>)}</Select></FormField><FormField label={tx("From amount")}><CurrencyAmountInput type="number" step="0.01" currency={accountOptions.find((account) => account.id === watch("fromAccountId"))?.currency} {...register("fromAmount", { valueAsNumber: true })} /></FormField></div>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]" data-testid="transfer-to-row"><FormField label={tx("To")} required><Select {...register("toAccountId", { required: true })} value={watch("toAccountId")} onChange={(event) => setValue("toAccountId", event.target.value, { shouldDirty: true, shouldValidate: true })}><option value="">{tx("Select")}</option>{accountOptions.map((account) => <option key={account.id} value={account.id} {...entityOptionIcon(account)}>{accountDisplayName(account)}</option>)}</Select></FormField><FormField label={tx("To amount")}><CurrencyAmountInput type="number" step="0.01" currency={accountOptions.find((account) => account.id === watch("toAccountId"))?.currency} {...register("toAmount", { valueAsNumber: true })} /></FormField></div>
    <FormField label={tx("Date")}><DateInput {...register("date", { required: true })} value={watch("date")} /></FormField><FormField label={tx("Description")}><Input {...register("description")} /></FormField>
  </form></Modal>;
}

export function mergeTransferAccounts(accounts: Account[], transfer?: Transfer) {
  const result = [...accounts];
  for (const account of [transfer?.fromAccount, transfer?.toAccount]) {
    if (account && !result.some((item) => item.id === account.id)) result.push(account);
  }
  return result;
}
