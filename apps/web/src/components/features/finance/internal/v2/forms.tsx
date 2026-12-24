import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { ChevronDown } from "lucide-react";
import { currencyPresentation } from "@telegram-system/shared";
import { NameAvatar } from "@/components/features/operations/dashboard/v2/name-avatar";
import { memberOptionIcon } from "@/components/ui/option-icon";
import { IconPicker } from "@/components/icons/icon-picker";
import { DateInput, Input as TextInput, Modal } from "@/components/ui/primitives";
import { Button, Input, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { localDate, mergeTransferAccounts, type TransferFormValues, type TransferModal } from "../finance-overview-modals";
import { transactionCategoryPurpose, useTransactionForm, type TransactionModalProps } from "../transaction-modal";
import { Amount, nativeBalance } from "./accounts";
import styles from "./forms.module.css";

function Sheet({ title, question, form, action, saving, onClose, children }: {
  title: string; question: string; form: string; action: string;
  saving?: boolean; onClose: () => void; children: ReactNode;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  // DateInput and IconPicker use document-level popovers, so keep the shared portal host.
  return <Modal open onClose={onClose} size="sm" loading={saving} title={title}
    leadingHeaderAction={<button className="text-blue-300" onClick={onClose}>{ru ? "Отмена" : "Cancel"}</button>}
    footer={<Button type="submit" form={form} loading={saving} className="w-full">{action}</Button>}>
    <div className={styles.sheet}>
      <h2 className="mb-3 text-2xl font-semibold tracking-tight">{question}</h2>
      {children}
    </div>
  </Modal>;
}

function MoneyInput({ currency, label, hidden, big = true, placeholder, ...input }:
  ComponentProps<"input"> & { currency?: string; label: string; big?: boolean }) {
  return <label className={styles.money} data-big={big}>
    {!hidden && <span>{label}</span>}
    <TextInput type="number" inputMode="decimal" min="0.01" step="0.01" aria-label={label}
      placeholder={placeholder ?? `0 ${currency ? currencyPresentation(currency).symbol : ""}`.trim()}
      onFocus={e => e.currentTarget.select()} {...input} />
  </label>;
}

/** The richest account first: it is also the one a new record starts with. */
function useRichestFirst(accounts: Account[]) {
  const { rates } = useFinanceDisplay();
  const value = (account: Account) => {
    const money = account.displayBalance ?? nativeBalance(account);
    return money ? toDisplayMoney(money.amount, money.currency, rates).amount : Number.NEGATIVE_INFINITY;
  };
  return [...accounts].sort((a, b) => value(b) - value(a) || 0);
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

/** Spending more than the account holds is allowed, but said aloud. */
function LowBalance({ account, amount }: { account?: Account; amount?: number }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const money = account && nativeBalance(account);
  if (!money || !amount || amount <= Number(money.amount)) return null;
  return <p role="status" className={styles.low}><b>{ru ? "На счёте меньше" : "The account holds less"}</b>
    {accountDisplayName(account)}: <Amount money={money} />. {ru ? "Записать всё равно можно." : "You can still record it."}</p>;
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

export function RecordTransaction(props: TransactionModalProps) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { initial, accounts, members, onSubmit, saving, onClose } = props;
  const f = useTransactionForm(props);
  const { register, watch, setValue, type, formId, errors } = f;
  const income = type === "income";
  const title = income ? (ru ? "Доход" : "Income") : (ru ? "Расход" : "Expense");
  const question = income ? (ru ? "Сколько пришло?" : "How much came in?") : (ru ? "Сколько потратил?" : "How much did you spend?");
  const action = income ? (ru ? "Записать доход" : "Record income") : (ru ? "Записать расход" : "Record expense");
  const change = (key: "accountId" | "categoryId" | "memberId" | "telegramChannelId", value: string) =>
    setValue(key, value, { shouldValidate: true, shouldDirty: true });
  const choices = useRichestFirst(initial?.account && !accounts.some(a => a.id === initial.accountId) ? [...accounts, initial.account] : accounts);
  const account = choices.find(a => a.id === f.accountId);
  const firstAccount = initial || f.accountId ? undefined : choices[0]?.id;
  // Income starts as ad revenue, an expense as the first own category; never silently as an investment or a salary.
  const purposeOf = (match: (purpose: string) => boolean) => f.availableCategories.find(c => match(transactionCategoryPurpose(c)));
  const starter = (income ? purposeOf(purpose => purpose === "channel-advertising-revenue") : f.availableCategories.find(c => !c.isSystem))
    ?? purposeOf(purpose => purpose !== "investment" && purpose !== "salary") ?? f.availableCategories[0];
  const firstCategory = initial || f.categoryId ? undefined : starter?.id;
  // The lists arrive after the window opens; a new record starts with their first items and an empty amount.
  useEffect(() => { if (firstAccount) setValue("accountId", firstAccount); }, [firstAccount, setValue]);
  useEffect(() => { if (firstCategory) setValue("categoryId", firstCategory); }, [firstCategory, setValue]);
  const amount = watch("amount");
  useEffect(() => { if (!initial && amount === 0) setValue("amount", Number.NaN); }, [initial, amount, setValue]);
  return <Sheet title={title} question={question} onClose={onClose} saving={saving} form={formId}
    action={initial ? (ru ? "Сохранить изменения" : "Save changes") : action}>
    <form id={formId} onSubmit={f.handleSubmit(value => onSubmit(value))}>
      <MoneyInput label={ru ? "Сумма" : "Amount"} currency={account?.currency}
        {...register("amount", { valueAsNumber: true, required: true, min: 0.01 })} />
      {!income && !initial && <LowBalance account={account} amount={amount} />}
      <input type="hidden" {...register("accountId", { required: true })} />
      <Accounts accounts={choices} value={f.accountId} choose={id => change("accountId", id)}
        label={income ? (ru ? "На какой счёт" : "To account") : (ru ? "С какого счёта" : "From account")} />
      <fieldset><legend>{income ? (ru ? "За что" : "For what") : (ru ? "На что" : "Spent on")}</legend>
        <input type="hidden" {...register("categoryId", { required: true })} />
        <SegmentedControl value={f.categoryId} onChange={id => change("categoryId", id)}
          options={f.availableCategories.map(c => ({ value: c.id, label: c.name }))} />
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
        <SegmentedControl ariaLabel={ru ? "Канал" : "Channel"} value={f.telegramChannelId}
          onChange={id => change("telegramChannelId", id === f.telegramChannelId ? "" : id)}
          options={f.ownChannels.map(c => ({ value: c.id, label: c.title,
            icon: <span className={styles.channel}><NameAvatar name={c.title} photoUrl={c.photoUrl} channel /></span> }))} />
        {!f.requiresTelegramChannel && <small className={styles.hint}>{ru ? "Можно не выбирать." : "Optional."}</small>}
      </fieldset>}
      <Details date={watch("date")} description={watch("description")}>
        <DateInput {...register("date", { required: true })} value={watch("date")} />
        <Input aria-label={ru ? "Описание" : "Description"} placeholder={ru ? "Описание" : "Description"} {...register("description")} />
        <IconPicker iconId={watch("iconId") ?? null} icon={initial?.iconPresentation} onChange={id => setValue("iconId", id)} />
        <SegmentedControl value={type} onChange={next => setValue("type", next)}
          options={[{ value: "income", label: ru ? "Доход" : "Income" }, { value: "expense", label: ru ? "Расход" : "Expense" }]} />
      </Details>
      {!!Object.keys(errors).length && <p role="alert">{ru ? "Проверь сумму, дату и обязательные поля" : "Check amount, date and required fields"}</p>}
    </form>
  </Sheet>;
}

export function RecordTransfer({ initial, accounts, onClose, onSubmit, saving }: ComponentProps<typeof TransferModal>) {
  const ru = useOptionalI18n()?.locale === "ru";
  const id = useId();
  const choices = useRichestFirst(mergeTransferAccounts(accounts, initial));
  const { register, handleSubmit, control, setValue, formState: { errors } } = useForm<TransferFormValues>({
    defaultValues: {
      fromAccountId: initial?.fromAccountId ?? "", toAccountId: initial?.toAccountId ?? "",
      fromAmount: initial ? Number(initial.fromAmount) : undefined, toAmount: initial ? Number(initial.toAmount) : undefined,
      date: localDate(initial?.date), description: initial?.description ?? "",
    },
  });
  const [from, to, amount, date, description] = useWatch({
    control, name: ["fromAccountId", "toAccountId", "fromAmount", "date", "description"],
  });
  const currency = (key: string) => choices.find(a => a.id === key)?.currency;
  const fromCurrency = currency(from) ?? (from === initial?.fromAccountId ? initial?.fromCurrency : undefined);
  const toCurrency = currency(to) ?? (to === initial?.toAccountId ? initial?.toCurrency : undefined);
  const firstFrom = initial || from ? undefined : choices[0]?.id;
  const firstTo = initial || to ? undefined : choices.find(a => a.id !== (from || choices[0]?.id))?.id;
  useEffect(() => { if (firstFrom) setValue("fromAccountId", firstFrom); }, [firstFrom, setValue]);
  useEffect(() => { if (firstTo) setValue("toAccountId", firstTo); }, [firstTo, setValue]);
  const different = fromCurrency !== toCurrency;
  // A saved fee or FX conversion is already an explicit receipt.
  const [manualReceipt, setManualReceipt] = useState(Boolean(initial && (initial.fromCurrency !== initial.toCurrency ||
    Number(initial.fromAmount) !== Number(initial.toAmount))));
  useEffect(() => {
    if (manualReceipt || !fromCurrency || !toCurrency) return;
    setValue("toAmount", different ? Number.NaN : amount);
  }, [amount, different, fromCurrency, toCurrency, manualReceipt, setValue]);
  return <Sheet title={ru ? "Перевод" : "Transfer"} question={ru ? "Сколько перевести?" : "How much to transfer?"}
    onClose={onClose} saving={saving} form={id}
    action={initial ? (ru ? "Сохранить изменения" : "Save changes") : (ru ? "Перевести" : "Transfer")}>
    <form id={id} onSubmit={handleSubmit(value => onSubmit({ ...value, toAmount: value.toAmount || value.fromAmount }))}>
      <MoneyInput label={ru ? "Сумма" : "Amount"} currency={fromCurrency}
        {...register("fromAmount", { required: true, valueAsNumber: true, min: 0.01 })} />
      {!initial && <LowBalance account={choices.find(a => a.id === from)} amount={amount} />}
      <input type="hidden" {...register("fromAccountId", { required: true })} />
      <Accounts label={ru ? "С какого счёта" : "From account"} accounts={choices} value={from}
        choose={key => setValue("fromAccountId", key, { shouldValidate: true })} />
      <input type="hidden" {...register("toAccountId", { required: true, validate: value => value !== from })} />
      <Accounts label={ru ? "На какой счёт" : "To account"} accounts={choices} value={to}
        choose={key => setValue("toAccountId", key, { shouldValidate: true })} />
      <fieldset><legend>{ru ? "Сколько пришло" : "Received"}</legend>
        <MoneyInput hidden big={false} label={ru ? "Сколько пришло" : "Received"} currency={toCurrency}
          placeholder={different ? undefined : ru ? "столько же" : "same amount"}
          {...register("toAmount", { valueAsNumber: true, required: different, min: 0.01,
            onChange: () => setManualReceipt(true),
          })} />
        <small className={styles.hint}>{ru ? "Впиши, если банк взял комиссию или поменял валюту." : "Enter for a fee or currency conversion."}</small>
      </fieldset>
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
