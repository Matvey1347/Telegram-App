import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { ChevronDown } from "lucide-react";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { channelOptionIcon, memberOptionIcon } from "@/components/ui/option-icon";
import { IconPicker } from "@/components/icons/icon-picker";
import { DateInput, Modal } from "@/components/ui/primitives";
import { Button, Input, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { localDate, mergeTransferAccounts, type TransferFormValues, type TransferModal } from "../finance-overview-modals";
import { useTransactionForm, type InternalTransactionValues, type TransactionModalProps } from "../transaction-modal";
import { Amount, nativeBalance } from "./accounts";
import { Direction } from "./direction";
import { categoryNames } from "./names";
import styles from "./forms.module.css";

export type MoneyKind = "expense" | "income" | "transfer";
export type MoneyValues = { transaction?: Partial<InternalTransactionValues>; transfer?: Partial<TransferFormValues> };
/** Set when the form is one tab of the "Finance" window: `values` start the form, `leave` takes them to another tab. */
export type MoneyTab = { values: MoneyValues; leave: (kind: MoneyKind, values: MoneyValues) => void };

function MoneyTabs({ kind, choose }: { kind: MoneyKind; choose: (kind: MoneyKind) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <div className="mb-4"><SegmentedControl tabs ariaLabel={ru ? "Что записать" : "What to record"} value={kind} onChange={choose} options={[
    { value: "expense", label: ru ? "Расход" : "Expense" }, { value: "income", label: ru ? "Доход" : "Income" },
    { value: "transfer", label: ru ? "Перевод" : "Transfer" },
  ]} /></div>;
}

function Sheet({ kind, title, question, form, action, saving, onClose, tabs, children }: {
  kind: MoneyKind; title: string; question: string; form: string; action: string; tabs?: ReactNode;
  saving?: boolean; onClose: () => void; children: ReactNode;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  // DateInput and IconPicker use document-level popovers, so keep the shared portal host.
  return <Modal open onClose={onClose} size="sm" loading={saving} title={tabs ? (ru ? "Финансы" : "Finance") : title}
    leadingHeaderAction={<button className="text-blue-300" onClick={onClose}>{ru ? "Отмена" : "Cancel"}</button>}
    footer={<Button type="submit" form={form} loading={saving} className="w-full">{action}</Button>}>
    <div className={styles.sheet}>
      {tabs}
      <h2 className="mb-3 flex items-center gap-2 text-2xl font-semibold tracking-tight"><Direction kind={kind} />{question}</h2>
      {children}
    </div>
  </Modal>;
}

function MoneyInput({ currency, label, ...input }: ComponentProps<"input"> & { currency?: string; label: string }) {
  return <label className="block rounded-xl border border-neutral-700 px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500">
    <span className="block text-xs text-neutral-500">{label}</span>
    <CurrencyAmountInput currency={currency} type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0" aria-label={label}
      className="!border-0 !bg-transparent !py-0 !pl-0 font-bold" onFocus={e => e.currentTarget.select()} {...input} />
  </label>;
}

function Accounts({ label, accounts, value, choose }: {
  label: string; accounts: Account[]; value: string; choose: (value: string) => void;
}) {
  return <fieldset><legend>{label}</legend>
    <SegmentedControl ariaLabel={label} value={value} onChange={choose}
      options={accounts.map(account => {
        const money = nativeBalance(account);
        return { value: account.id, label: accountDisplayName(account),
          icon: money && <small className="block"><Amount money={money} /></small> };
      })} />
  </fieldset>;
}

function Details({ date, description, children }: { date: string; description?: string; children: ReactNode }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <details className="rounded-2xl border border-neutral-800 px-3">
    <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 font-medium wrap-anywhere">
      {date === localDate() ? (ru ? "Сегодня" : "Today") : date}, {description || (ru ? "без описания" : "no description")}
      <ChevronDown size={18} className="shrink-0" />
    </summary>
    <div className="space-y-3 pb-3">{children}</div>
  </details>;
}

export function RecordTransaction({ tab, ...props }: Omit<TransactionModalProps, "title"> & { title?: string; tab?: MoneyTab }) {
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const ru = i18n?.locale === "ru";
  const { initial, accounts, members, onSubmit, saving, onClose } = props;
  const f = useTransactionForm({ ...props, draft: tab?.values.transaction });
  const { register, watch, setValue, type, formId, errors } = f;
  const nameOf = t ? categoryNames(f.availableCategories, t) : (c: { name: string }) => c.name;
  const income = type === "income";
  const title = income ? (ru ? "Доход" : "Income") : (ru ? "Расход" : "Expense");
  const question = income ? (ru ? "Сколько пришло?" : "How much came in?") : (ru ? "Сколько потратил?" : "How much did you spend?");
  const action = income ? (ru ? "Записать доход" : "Record income") : (ru ? "Записать расход" : "Record expense");
  const change = (key: "accountId" | "categoryId" | "memberId" | "telegramChannelId", value: string) =>
    setValue(key, value, { shouldValidate: true, shouldDirty: true });
  const choices = initial?.account && !accounts.some(a => a.id === initial.accountId) ? [...accounts, initial.account] : accounts;
  return <Sheet kind={type} title={title} question={question} onClose={onClose} saving={saving} form={formId}
    // Once a transfer was typed, an expense and an income are its two sides, so they swap values too.
    tabs={tab && <MoneyTabs kind={type} choose={kind => kind === "transfer" || tab.values.transfer
      ? tab.leave(kind, { ...tab.values, transaction: f.getValues() }) : setValue("type", kind)} />}
    action={initial ? (ru ? "Сохранить изменения" : "Save changes") : action}>
    <form id={formId} onSubmit={f.handleSubmit(value => onSubmit(value))}>
      <MoneyInput label={ru ? "Сумма" : "Amount"} currency={choices.find(a => a.id === f.accountId)?.currency}
        {...register("amount", { valueAsNumber: true, required: true, min: 0.01 })} />
      <input type="hidden" {...register("accountId", { required: true })} />
      <Accounts accounts={choices} value={f.accountId} choose={id => change("accountId", id)}
        label={income ? (ru ? "На какой счёт" : "To account") : (ru ? "С какого счёта" : "From account")} />
      <fieldset><legend>{income ? (ru ? "За что" : "For what") : (ru ? "На что" : "Spent on")}</legend>
        <input type="hidden" {...register("categoryId", { required: true })} />
        <SegmentedControl value={f.categoryId} onChange={id => change("categoryId", id)}
          options={f.availableCategories.map(c => ({ value: c.id, label: nameOf(c) }))} />
      </fieldset>
      {f.requiresMember && <fieldset><legend>{f.isInvestment ? (ru ? "Инвестор" : "Investor") : (ru ? "Участник" : "Member")}</legend>
        <input type="hidden" {...register("memberId", { required: true })} />
        <Select value={f.memberId} onChange={e => change("memberId", e.target.value)}>
          <option value="" disabled>{ru ? "Выбрать" : "Select"}</option>
          {members.map(m => <option key={m.id} value={m.id} {...memberOptionIcon(m)}>{m.user.name}</option>)}
        </Select>
      </fieldset>}
      {f.showsTelegramChannel && <fieldset><legend>{ru ? "Канал" : "Channel"}</legend>
        <input type="hidden" {...register("telegramChannelId", { required: f.requiresTelegramChannel })} />
        <Select value={f.telegramChannelId} onChange={e => change("telegramChannelId", e.target.value)}>
          <option value="">{ru ? "Без канала" : "No channel"}</option>
          {f.ownChannels.map(c => <option key={c.id} value={c.id} {...channelOptionIcon(c)}>{c.title}{c.username && " @" + c.username}</option>)}
        </Select>
      </fieldset>}
      <Details date={watch("date")} description={watch("description")}>
        <DateInput {...register("date", { required: true })} value={watch("date")} />
        <Input aria-label={ru ? "Описание" : "Description"} placeholder={ru ? "Описание" : "Description"} {...register("description")} />
        <IconPicker iconId={watch("iconId") ?? null} icon={initial?.iconPresentation} onChange={id => setValue("iconId", id)} />
        {!tab && <SegmentedControl value={type} onChange={next => setValue("type", next)}
          options={[{ value: "income", label: ru ? "Доход" : "Income" }, { value: "expense", label: ru ? "Расход" : "Expense" }]} />}
      </Details>
      {!!Object.keys(errors).length && <p role="alert">{ru ? "Проверь сумму, дату и обязательные поля" : "Check amount, date and required fields"}</p>}
    </form>
  </Sheet>;
}

export function RecordTransfer({ initial, accounts, onClose, onSubmit, saving, tab }: ComponentProps<typeof TransferModal> & { tab?: MoneyTab }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const id = useId();
  const choices = mergeTransferAccounts(accounts, initial);
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm<TransferFormValues>({
    defaultValues: {
      fromAccountId: initial?.fromAccountId ?? "", toAccountId: initial?.toAccountId ?? "",
      fromAmount: initial ? Number(initial.fromAmount) : undefined, toAmount: initial ? Number(initial.toAmount) : undefined,
      date: localDate(initial?.date), description: initial?.description ?? "", ...tab?.values.transfer,
    },
  });
  const [from, to, amount, date, description] = useWatch({
    control, name: ["fromAccountId", "toAccountId", "fromAmount", "date", "description"],
  });
  const currency = (key: string) => choices.find(a => a.id === key)?.currency;
  const fromCurrency = currency(from) ?? (from === initial?.fromAccountId ? initial?.fromCurrency : undefined);
  const toCurrency = currency(to) ?? (to === initial?.toAccountId ? initial?.toCurrency : undefined);
  const different = fromCurrency !== toCurrency;
  // A saved fee or FX conversion is already an explicit receipt.
  const [manualReceipt, setManualReceipt] = useState(Boolean(tab?.values.transfer?.toAmount || initial && (initial.fromCurrency !== initial.toCurrency ||
    Number(initial.fromAmount) !== Number(initial.toAmount))));
  useEffect(() => {
    if (manualReceipt || !fromCurrency || !toCurrency) return;
    setValue("toAmount", different ? Number.NaN : amount);
  }, [amount, different, fromCurrency, toCurrency, manualReceipt, setValue]);
  return <Sheet kind="transfer" title={ru ? "Перевод" : "Transfer"} question={ru ? "Сколько перевести?" : "How much to transfer?"}
    onClose={onClose} saving={saving} form={id}
    tabs={tab && <MoneyTabs kind="transfer" choose={kind => tab.leave(kind, { ...tab.values,
      transfer: { ...getValues(), toAmount: manualReceipt ? getValues("toAmount") : undefined } })} />}
    action={initial ? (ru ? "Сохранить изменения" : "Save changes") : (ru ? "Перевести" : "Transfer")}>
    <form id={id} onSubmit={handleSubmit(value => onSubmit({ ...value, toAmount: value.toAmount || value.fromAmount }))}>
      <MoneyInput label={ru ? "Сумма" : "Amount"} currency={fromCurrency}
        {...register("fromAmount", { required: true, valueAsNumber: true, min: 0.01 })} />
      <input type="hidden" {...register("fromAccountId", { required: true })} />
      <Accounts label={ru ? "С какого счёта" : "From account"} accounts={choices} value={from}
        choose={key => setValue("fromAccountId", key, { shouldValidate: true })} />
      <input type="hidden" {...register("toAccountId", { required: true, validate: value => value !== from })} />
      <Accounts label={ru ? "На какой счёт" : "To account"} accounts={choices} value={to}
        choose={key => setValue("toAccountId", key, { shouldValidate: true })} />
      <MoneyInput label={ru ? "Сколько пришло" : "Received"} currency={toCurrency}
        placeholder={different ? "0" : ru ? "Столько же" : "Same amount"}
        {...register("toAmount", { valueAsNumber: true, required: different, min: 0.01,
          onChange: () => setManualReceipt(true),
        })} />
      <small>{ru ? "Впиши, если банк взял комиссию или поменял валюту." : "Enter for a fee or currency conversion."}</small>
      <Details date={date} description={description}>
        <DateInput {...register("date", { required: true })} value={date} />
        <Input aria-label={ru ? "Описание" : "Description"} placeholder={ru ? "Описание" : "Description"} {...register("description")} />
      </Details>
      {!!Object.keys(errors).length && <p role="alert">{errors.toAccountId?.type === "validate"
        ? (ru ? "Выбери другой счёт" : "Choose a different account")
        : (ru ? "Проверь счета, суммы и дату" : "Check accounts, amounts and date")}</p>}
    </form>
  </Sheet>;
}
