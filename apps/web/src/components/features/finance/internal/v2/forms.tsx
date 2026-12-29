import { useEffect, useId, useLayoutEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ChevronDown } from "lucide-react";
import { currencyPresentation } from "@telegram-system/shared";
import { NameAvatar } from "@/components/features/operations/dashboard/v2/name-avatar";
import { memberOptionIcon } from "@/components/ui/option-icon";
import { IconPicker } from "@/components/icons/icon-picker";
import { DateInput, Modal } from "@/components/ui/primitives";
import { Button, Input, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import type { Account } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { convertMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useI18n } from "@/providers/i18n-provider";
import { localDate, mergeTransferAccounts, type TransferFormValues, type TransferModal } from "../finance-overview-modals";
import { transactionCategoryPurpose, useTransactionForm, type InternalTransactionValues, type TransactionModalProps } from "../transaction-modal";
import { Amount, nativeBalance } from "./accounts";
import { AccountField } from "@/components/ui/v2/account-field";
import { StepField } from "@/components/ui/v2/step-parts";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { Direction } from "./direction";
import { categoryNames } from "./names";
import styles from "./forms.module.css";
import { channelName } from "@/lib/channel-name";

export type MoneyKind = "expense" | "income" | "transfer";
export type MoneyValues = { transaction?: Partial<InternalTransactionValues>; transfer?: Partial<TransferFormValues>; chosen?: { from: boolean; to: boolean }; transactionChosen?: boolean };
/** Set when the form is one tab of the "Finance" window: `values` start the form, `leave` takes them to another tab. */
export type MoneyTab = {
  standalone: boolean;
  restored: boolean;
  activeDraft: boolean;
  accountsReady: boolean;
  retryAccounts?: () => void;
  update: (value: { kind: MoneyKind; values: MoneyValues }) => void;
  values: MoneyValues; leave: (kind: MoneyKind, values: MoneyValues) => void };

function MoneyTabs({ kind, choose }: { kind: MoneyKind; choose: (kind: MoneyKind) => void }) {
  const { t } = useI18n();
  return <div className="mb-4"><SegmentedControl tabs ariaLabel={t("moneyForm.whatToRecord")} value={kind} onChange={choose} options={[
    { value: "expense", label: t("moneyForm.expense") }, { value: "income", label: t("moneyForm.income") },
    { value: "transfer", label: t("moneyForm.transfer") },
  ]} /></div>;
}

function Sheet({ retryAccounts, iconPending, kind, title, question, form, action, saving, onClose, tabs, children }: {
  retryAccounts?: () => void; kind: MoneyKind; title: string; question: string; form: string; action: string; tabs?: ReactNode;
  saving?: boolean; iconPending?: boolean; onClose: () => void; children: ReactNode;
}) {
  const { t } = useI18n();
  // DateInput and IconPicker use document-level popovers, so keep the shared portal host.
  return <Modal open onClose={onClose} size="sm" loading={saving} title={tabs ? t("moneyForm.finance") : title}
    leadingHeaderAction={<button className="text-blue-300" onClick={onClose}>{t("moneyForm.cancel")}</button>}
    footer={<Button type="submit" form={form} disabled={!!retryAccounts || iconPending} loading={saving} className="w-full">{action}</Button>}>
    <div className={styles.sheet}>
      {tabs}
      <h2 className="mb-3 flex items-center gap-2 text-2xl font-semibold tracking-tight"><Direction kind={kind} />{question}</h2>
      {retryAccounts && <div role="alert" className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {t("moneyForm.accountsFailed")}
        <Button variant="secondary" onClick={retryAccounts}>{t("moneyForm.retry")}</Button>
      </div>}
      {children}
    </div>
  </Modal>;
}

function MoneyInput({ currency, label, placeholder, value, onChange, ...input }:
  Omit<ComponentProps<"input">, "value" | "onChange"> & {
    currency?: string; label: string; value?: number; onChange: (value: number) => void;
  }) {
  const { locale } = useI18n();
  const [typed, setTyped] = useState("");
  // Keep the trailing separator and zeros while typing. Automatic receipts use the same locale.
  const text = typed && Object.is(Number(typed), value) ? typed : Number.isFinite(value) ? String(value) : "";
  return <StepField label={label}>
    <CurrencyAmountInput currency={currency} type="text" inputMode="decimal" pattern="([0-9]+([.,][0-9]{0,2})?|[.,][0-9]{1,2})"
      value={locale === "ru" ? text.replace(".", ",") : text} onChange={event => {
        const next = event.target.value.replace(",", ".");
        if (!/^\d*\.?\d*$/.test(next)) return;
        setTyped(next);
        onChange(next ? Number(next) : Number.NaN);
      }}
      aria-label={label} aria-description={currency ? currencyPresentation(currency).symbol : undefined}
      placeholder={placeholder ?? "0"} onFocus={e => e.currentTarget.select()} {...input} />
  </StepField>;
}

const requiredAmount = { min: 0.01, validate: (value: number) => Number.isFinite(value) };

/**
 * The richest account first: it is also the one a new record starts with. Balances are compared in one currency;
 * when some of them cannot be converted the order stays as it is, and only a single account is chosen by itself.
 */
function useRichestFirst(accounts: Account[]) {
  const { primaryCurrency, rates } = useFinanceDisplay();
  const target = primaryCurrency ?? accounts[0]?.currency;
  const balances = new Map(accounts.map(account => {
    const shown = account.displayBalance;
    const money = shown && !shown.rateUnavailable ? shown : nativeBalance(account);
    return [account.id, money ? { money, value: convertMoney(money.amount, money.currency, target, rates) } : undefined];
  }));
  const known = [...balances.values()].flatMap(balance => balance ?? []);
  // Without a common rate one currency can still be compared with itself.
  const single = known.every(({ money }) => money.currency === known[0].money.currency);
  if (!single && known.some(({ value }) => value === null)) return { choices: accounts, start: accounts.length === 1 ? accounts : [] };
  const worth = ({ id }: Account) => {
    const balance = balances.get(id);
    return balance ? single ? Number(balance.money.amount) : balance.value! : Number.NEGATIVE_INFINITY;
  };
  const choices = [...accounts].sort((a, b) => worth(b) - worth(a) || 0);
  return { choices, start: choices };
}

function Accounts({ label, accounts, value, choose }: {
  label: string; accounts: Account[]; value: string; choose: (value: string) => void;
}) {
  const { locale } = useI18n();
  return <AccountField label={label} accounts={accounts} value={accounts.some(a => a.id === value) ? value : ""} onChange={choose} meta={account => {
    const balance = nativeBalance(account);
    return balance ? moneyLabel(balance.amount, balance.currency, locale) : undefined;
  }} />;
}

/** Spending more than the account holds is allowed, but said aloud. */
function LowBalance({ account, amount }: { account?: Account; amount?: number }) {
  const { t } = useI18n();
  const money = account && nativeBalance(account);
  if (!money || !amount || amount <= Number(money.amount)) return null;
  return <p role="status" className={styles.low}><b>{t("moneyForm.lowBalance")}</b>
    {accountDisplayName(account)}: <Amount money={money} />. {t("moneyForm.lowBalanceNote")}</p>;
}

function Details({ date, description, children, dateInput, noteInput }: {
  date: string; description?: string; children?: ReactNode;
  dateInput: ComponentProps<typeof DateInput>; noteInput: ComponentProps<typeof Input>;
}) {
  const { t } = useI18n();
  return <details className="rounded-2xl border border-neutral-800 px-3">
    <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 font-medium wrap-anywhere">
      {date === localDate() ? t("moneyForm.today") : date}, {description || t("moneyForm.noDescription")}
      <ChevronDown size={18} className="shrink-0" />
    </summary>
    <div className="space-y-3 pb-3">
      <StepField label={t("moneyForm.date")} plain><DateInput aria-label={t("moneyForm.date")} {...dateInput} value={date} /></StepField>
      <StepField label={t("moneyForm.description")}><Input aria-label={t("moneyForm.description")} placeholder={t("moneyForm.description")} {...noteInput} /></StepField>
      {children}
    </div>
  </details>;
}

export function RecordTransaction({ tab, ...props }: Omit<TransactionModalProps, "title"> & { title?: string; tab?: MoneyTab }) {
  const { t } = useI18n();
  const { initial, accounts, members, onSubmit, saving, onClose } = props;
  const [empty] = useState({});
  const f = useTransactionForm({ ...props, draft: tab?.values.transaction ?? (tab && !initial ? empty : undefined) });
  const [edited, edit] = useState(!!tab?.activeDraft);
  const transaction = useWatch({ control: f.control });
  const update = tab?.update, values = tab?.values;
  const [iconPending, setIconPending] = useState(false);
  const [transactionChosen, setTransactionChosen] = useState(tab?.values.transactionChosen ?? false);
  const { register, watch, setValue, type, formId, errors } = f;
  // An immediate Escape must see this edit before the next browser event.
  useLayoutEffect(() => {
    if (edited) update?.({ kind: type, values: { ...values, transaction, transactionChosen } });
  }, [edited, update, type, values, transaction, transactionChosen]);
  const nameOf = categoryNames(f.availableCategories, t);
  const income = type === "income";
  const categoryLabel = income ? t("moneyForm.forWhat") : t("moneyForm.spentOn");
  const title = income ? t("moneyForm.income") : t("moneyForm.expense");
  const question = income ? t("moneyForm.howMuchIn") : t("moneyForm.howMuchOut");
  const action = income ? t("moneyForm.recordIncome") : t("moneyForm.recordExpense");
  const change = (key: "accountId" | "categoryId" | "memberId" | "telegramChannelId", value: string) => {
    edit(true);
    setValue(key, value, { shouldValidate: true, shouldDirty: true });
  };
  const { choices, start } = useRichestFirst(initial?.account && !accounts.some(a => a.id === initial.accountId) ? [...accounts, initial.account] : accounts);
  const account = choices.find(a => a.id === f.accountId);
  const restored = tab?.restored;
  const missingAccount = restored && tab.accountsReady && !account && f.accountId !== initial?.accountId;
  useEffect(() => {
    if (missingAccount && f.accountId) setValue("accountId", "");
  }, [missingAccount, f.accountId, setValue]);
  const firstAccount = initial || restored || f.accountId ? undefined : start[0]?.id;
  // Income starts as ad revenue, an expense as the first own category; never silently as an investment or a salary.
  const purposeOf = (match: (purpose: string) => boolean) => f.availableCategories.find(c => match(transactionCategoryPurpose(c)));
  const starter = (income ? purposeOf(purpose => purpose === "channel-advertising-revenue") : f.availableCategories.find(c => !c.isSystem))
    ?? purposeOf(purpose => purpose !== "investment" && purpose !== "salary") ?? f.availableCategories[0];
  const firstCategory = initial || restored || f.categoryId ? undefined : starter?.id;
  // The lists arrive after the window opens; a new record starts with their first items and an empty amount.
  useEffect(() => { if (firstAccount) setValue("accountId", firstAccount); }, [firstAccount, setValue]);
  useEffect(() => { if (firstCategory) setValue("categoryId", firstCategory); }, [firstCategory, setValue]);
  const amount = watch("amount");
  // The shared form starts every new record at 0, on opening and when its lists arrive. A zero typed later ("0.50") is the user's.
  const { open, initialType, categories } = props;
  // A tab of "Finance" keeps the amount brought from another tab, and its form is not reset when the categories arrive.
  const brought = Boolean(tab?.values.transaction?.amount);
  const resetBy = tab ? undefined : categories;
  useEffect(() => { if (open && !initial && !brought) setValue("amount", Number.NaN); }, [open, initial, brought, initialType, resetBy, setValue]);
  return <Sheet retryAccounts={tab?.retryAccounts} iconPending={iconPending} kind={type} title={title} question={question} onClose={onClose} saving={saving} form={formId}
    // Once a transfer was typed, an expense and an income are its two sides, so they swap values too.
    tabs={tab && !tab.standalone && <MoneyTabs kind={type} choose={kind => kind === "transfer" || tab.values.transfer
      ? tab.leave(kind, { ...tab.values, transactionChosen, transaction: f.getValues() }) : setValue("type", kind)} />}
    action={initial ? t("moneyForm.save") : action}>
    <form onChange={() => edit(true)} id={formId} onSubmit={f.handleSubmit(value => onSubmit(value))}>
      <Controller control={f.control} name="amount" rules={requiredAmount} render={({ field }) =>
        <MoneyInput label={t("moneyForm.amount")} currency={account?.currency} {...field} />} />
      {!income && !initial && <LowBalance account={account} amount={amount} />}
      <input type="hidden" {...register("accountId", { required: true, validate: id => !restored || (tab.accountsReady && (id === initial?.accountId || choices.some(a => a.id === id))) })} />
      <Accounts accounts={choices} value={f.accountId} choose={id => { setTransactionChosen(true); change("accountId", id); }}
        label={income ? t("moneyForm.toAccount") : t("moneyForm.fromAccount")} />
      {missingAccount && <p role="alert">{t("moneyForm.chooseAccount")}</p>}
      <input type="hidden" {...register("categoryId", { required: true, validate: id => !restored || f.availableCategories.some(c => c.id === id) })} />
      <StepField label={categoryLabel} plain>
        <Select aria-label={categoryLabel} value={categories ? f.categoryId : ""} disabled={!categories} onChange={event => change("categoryId", event.target.value)}>
          {f.availableCategories.map(category => {
            const name = nameOf(category);
            return <option key={category.id} value={category.id} data-icon={category.iconPresentation}
              data-icon-fallback={name}>{name}</option>;
          })}
        </Select>
      </StepField>
      {restored && categories && !f.categoryId && <p role="alert">{t("moneyForm.chooseCategory")}</p>}
      {f.requiresMember && <StepField plain label={f.isInvestment ? t("moneyForm.investor") : t("moneyForm.member")}>
        <input type="hidden" {...register("memberId", { required: true })} />
        <Select aria-label={f.isInvestment ? t("moneyForm.investor") : t("moneyForm.member")} value={f.memberId} onChange={e => change("memberId", e.target.value)}>
          <option value="" disabled>{t("moneyForm.select")}</option>
          {members.map(m => <option key={m.id} value={m.id} {...memberOptionIcon(m)}>{m.user.name}</option>)}
        </Select>
      </StepField>}
      {f.showsTelegramChannel && <fieldset><legend>{t("moneyForm.channel")}</legend>
        <input type="hidden" {...register("telegramChannelId", { required: f.requiresTelegramChannel })} />
        <SegmentedControl ariaLabel={t("moneyForm.channel")} value={f.telegramChannelId}
          onChange={id => change("telegramChannelId", id === f.telegramChannelId ? "" : id)}
          options={f.ownChannels.map(c => ({ value: c.id, label: channelName(c.title),
            icon: <span className={styles.channel}><NameAvatar name={c.title} photoUrl={c.photoUrl} channel /></span> }))} />
        {!f.requiresTelegramChannel && <small className={styles.hint}>{t("moneyForm.optional")}</small>}
      </fieldset>}
      <Details dateInput={register("date", { required: true, onChange: () => edit(true) })} noteInput={register("description")} date={watch("date")} description={watch("description")}>
        <IconPicker iconId={watch("iconId") ?? null} icon={initial?.iconPresentation} onPendingChange={setIconPending} onChange={id => { edit(true); setValue("iconId", id); }} />
        {(!tab || tab.standalone) && <SegmentedControl value={type} onChange={next => { edit(true); setValue("type", next); }}
          options={[{ value: "income", label: t("moneyForm.income") }, { value: "expense", label: t("moneyForm.expense") }]} />}
      </Details>
      {!!Object.keys(errors).length && <p role="alert">{t("moneyForm.check")}</p>}
    </form>
  </Sheet>;
}

export function RecordTransfer({ initial, accounts, onClose, onSubmit, saving, tab }: ComponentProps<typeof TransferModal> & { tab?: MoneyTab }) {
  const { t } = useI18n();
  const id = useId();
  const { choices, start } = useRichestFirst(mergeTransferAccounts(accounts, initial));
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm<TransferFormValues>({
    defaultValues: {
      fromAccountId: initial?.fromAccountId ?? "", toAccountId: initial?.toAccountId ?? "",
      fromAmount: initial ? Number(initial.fromAmount) : undefined, toAmount: initial ? Number(initial.toAmount) : undefined,
      date: localDate(initial?.date), description: initial?.description ?? "", ...tab?.values.transfer,
    },
  });
  const [edited, edit] = useState(!!tab?.activeDraft);
  const transfer = useWatch({ control });
  const { fromAccountId: from = "", toAccountId: to = "", fromAmount: amount, date = "", description } = transfer;
  const currency = (key: string) => choices.find(a => a.id === key)?.currency;
  const fromCurrency = currency(from) ?? (from === initial?.fromAccountId ? initial?.fromCurrency : undefined);
  const toCurrency = currency(to) ?? (to === initial?.toAccountId ? initial?.toCurrency : undefined);
  const restored = tab?.restored;
  // Merging the original accounts must not make an archived source available as a destination (or vice versa).
  const active = new Set(accounts.map(a => a.id));
  const available = (key: string, original?: string) => !restored || key === original || active.has(key);
  const fromAllowed = (key: string) => available(key, initial?.fromAccountId);
  const toAllowed = (key: string) => available(key, initial?.toAccountId);
  const missingFrom = restored && tab.accountsReady && !fromAllowed(from);
  const missingTo = restored && tab.accountsReady && !toAllowed(to);
  useEffect(() => {
    if (missingFrom && from) setValue("fromAccountId", "");
    if (missingTo && to) setValue("toAccountId", "");
  }, [missingFrom, missingTo, from, to, setValue]);
  const firstFrom = initial || restored || from ? undefined : start[0]?.id;
  const firstTo = initial || restored || to ? undefined : start.find(a => a.id !== (from || start[0]?.id))?.id;
  useEffect(() => { if (firstFrom) setValue("fromAccountId", firstFrom); }, [firstFrom, setValue]);
  useEffect(() => { if (firstTo) setValue("toAccountId", firstTo); }, [firstTo, setValue]);
  // Defaults are useful within the transfer, but must not overwrite an account carried from another tab.
  const [chosen, setChosen] = useState(tab?.values.chosen ?? { from: false, to: false });
  const different = fromCurrency !== toCurrency;
  // A saved fee or FX conversion is already an explicit receipt.
  const [manualReceipt, setManualReceipt] = useState(Boolean(tab?.values.transfer?.toAmount || initial && (initial.fromCurrency !== initial.toCurrency ||
    Number(initial.fromAmount) !== Number(initial.toAmount))));
  useEffect(() => {
    if (manualReceipt || !fromCurrency || !toCurrency) return;
    setValue("toAmount", different ? Number.NaN : amount ?? Number.NaN);
  }, [amount, different, fromCurrency, toCurrency, manualReceipt, setValue]);
  const update = tab?.update, values = tab?.values;
  useLayoutEffect(() => {
    if (edited) update?.({ kind: "transfer", values: { ...values, chosen,
      transfer: { ...transfer, toAmount: manualReceipt ? transfer.toAmount : undefined } } });
  }, [edited, update, values, chosen, transfer, manualReceipt]);
  return <Sheet retryAccounts={tab?.retryAccounts} kind="transfer" title={t("moneyForm.transfer")} question={t("moneyForm.howMuchMove")}
    onClose={onClose} saving={saving} form={id}
    tabs={tab && !tab.standalone && <MoneyTabs kind="transfer" choose={kind => tab.leave(kind, { ...tab.values,
      chosen, transfer: { ...getValues(), toAmount: manualReceipt ? getValues("toAmount") : undefined } })} />}
    action={initial ? t("moneyForm.save") : t("moneyForm.doTransfer")}>
    <form onChange={() => edit(true)} id={id} onSubmit={handleSubmit(value => onSubmit({ ...value, toAmount: value.toAmount || value.fromAmount }))}>
      <Controller control={control} name="fromAmount" rules={requiredAmount} render={({ field }) =>
        <MoneyInput label={t("moneyForm.amount")} currency={fromCurrency} {...field} />} />
      {!initial && <LowBalance account={choices.find(a => a.id === from)} amount={amount} />}
      <input type="hidden" {...register("fromAccountId", { required: true, validate: id => !restored || (tab.accountsReady && fromAllowed(id)) })} />
      <Accounts label={t("moneyForm.fromAccount")} accounts={choices.filter(a => fromAllowed(a.id))} value={from}
        choose={key => { edit(true); setChosen(current => ({ ...current, from: true })); setValue("fromAccountId", key, { shouldValidate: true }); }} />
      {missingFrom && <p role="alert">{t("moneyForm.chooseAccount")}</p>}
      <input type="hidden" {...register("toAccountId", { required: true, validate: {
        different: value => value !== from, available: id => !restored || (tab.accountsReady && toAllowed(id)),
      } })} />
      <Accounts label={t("moneyForm.toAccount")} accounts={choices.filter(a => toAllowed(a.id))} value={to}
        choose={key => { edit(true); setChosen(current => ({ ...current, to: true })); setValue("toAccountId", key, { shouldValidate: true }); }} />
      {missingTo && <p role="alert">{t("moneyForm.chooseAccount")}</p>}
      <div>
        <Controller control={control} name="toAmount" rules={{ min: 0.01, validate: value => !different || Number.isFinite(value) }}
          render={({ field }) => <MoneyInput label={t("moneyForm.received")} currency={toCurrency}
            placeholder={different ? undefined : t("moneyForm.sameAmount")} {...field}
            onChange={value => { setManualReceipt(true); field.onChange(value); }} />} />
        <small className={styles.hint}>{t("moneyForm.receivedNote")}</small>
      </div>
      <Details dateInput={register("date", { required: true, onChange: () => edit(true) })} noteInput={register("description")} date={date} description={description} />
      {!!Object.keys(errors).length && <p role="alert">{errors.toAccountId?.type === "different"
        ? t("moneyForm.otherAccount")
        : t("moneyForm.checkTransfer")}</p>}
    </form>
  </Sheet>;
}
