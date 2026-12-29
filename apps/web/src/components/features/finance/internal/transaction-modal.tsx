"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import type {
  Account,
  TelegramChannelSelectOption as TelegramChannel,
  Transaction,
  TransactionCategory,
  WorkspaceMemberSelectOption as WorkspaceMember,
} from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import {
  DateInput,
  FormField,
  Input,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { IconPicker } from "@/components/icons/icon-picker";
import {
  channelOptionIcon,
  entityOptionIcon,
  memberOptionIcon,
} from "@/components/ui/option-icon";
import { ModalActions } from "./finance-modal-actions";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { categoryNames } from "./v2/names";

export type InternalTransactionValues = {
  accountId: string;
  type: "income" | "expense";
  amount: number;
  categoryId: string;
  memberId?: string;
  telegramChannelId?: string;
  description?: string;
  date: string;
  iconId?: string | null;
};

type CategoryPurpose =
  | "investment"
  | "salary"
  | "buy-channels"
  | "advertising-expense"
  | "channel-advertising-revenue"
  | "standard";

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizedCategoryName(category: TransactionCategory) {
  return category.name.trim().toLowerCase();
}

export function transactionCategoryPurpose(
  category?: TransactionCategory | null,
): CategoryPurpose {
  if (!category) return "standard";
  const name = normalizedCategoryName(category);
  if (
    category.type === "expense" &&
    (category.key === "salary" ||
      category.key === "salaries" ||
      name === "salary" ||
      name === "salaries")
  ) {
    return "salary";
  }
  if (
    category.type === "income" &&
    (category.key === "investment" || name === "investment")
  ) {
    return "investment";
  }
  if (
    category.type === "expense" &&
    (category.key === "buy_channels" ||
      name === "buy channels" ||
      name === "buy channels (legacy)")
  ) {
    return "buy-channels";
  }
  if (
    category.type === "income" &&
    (category.key === "channel_advertising_revenue" ||
      name === "channel advertising revenue" ||
      name === "ad sales")
  ) {
    return "channel-advertising-revenue";
  }
  if (
    category.type === "expense" &&
    (category.key === "advertising" || name === "advertising")
  ) {
    return "advertising-expense";
  }
  return "standard";
}

function transactionDefaults(
  initial?: Transaction,
  categories?: TransactionCategory[],
  newType: InternalTransactionValues["type"] = "expense",
  draft?: Partial<InternalTransactionValues>,
): InternalTransactionValues {
  const legacyCategoryId = initial
    ? categories?.find((category) => {
        const legacyName = initial.category.trim().toLowerCase();
        return (
          category.type === initial.type &&
          (category.name.trim().toLowerCase() === legacyName ||
            category.key?.trim().toLowerCase() === legacyName)
        );
      })?.id
    : undefined;
  const storedCategoryId = initial?.categoryId ?? initial?.categoryRef?.id;
  const categoryId =
    categories === undefined ||
    categories.some((category) => category.id === storedCategoryId)
      ? (storedCategoryId ?? legacyCategoryId ?? "")
      : (legacyCategoryId ?? "");
  return initial
    ? {
        accountId: initial.accountId,
        type: initial.type,
        amount: Number(initial.amount),
        categoryId,
        memberId:
          initial.memberId ?? initial.investment?.workspaceMemberId ?? "",
        telegramChannelId:
          initial.telegramChannel?.id ??
          initial.purchasedTelegramChannel?.id ??
          "",
        description: initial.description ?? "",
        date: formatLocalDate(new Date(initial.date)),
        iconId: initial.iconId ?? null,
        ...draft,
      }
    : {
        accountId: "",
        type: newType,
        amount: 0,
        categoryId: "",
        memberId: "",
        telegramChannelId: "",
        description: "",
        date: formatLocalDate(new Date()),
        iconId: null,
        ...draft,
      };
}

export type TransactionModalProps = {
  open: boolean;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (values: InternalTransactionValues) => void;
  title: string;
  accounts: Account[];
  categories?: TransactionCategory[];
  members: WorkspaceMember[];
  initial?: Transaction;
  /** Type of a new transaction; ignored while editing. */
  initialType?: InternalTransactionValues["type"];
  /** Already typed values a new transaction starts with. Keep the object stable: a new one resets the form. */
  draft?: Partial<InternalTransactionValues>;
};

export function useTransactionForm({ open, initial, initialType, draft, accounts, categories }: Omit<TransactionModalProps, "title">) {
  const formId = useId();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    getValues, control,
    formState: { errors },
  } = useForm<InternalTransactionValues>({
    defaultValues: transactionDefaults(initial, categories, initialType, draft),
  });
  const lastAutoMemberIdRef = useRef("");
  const type = watch("type");
  const accountId = watch("accountId");
  const categoryId = watch("categoryId");
  const memberId = watch("memberId") ?? "";
  const telegramChannelId = watch("telegramChannelId") ?? "";
  const availableCategories = useMemo(
    () => (categories ?? []).filter((category) => category.type === type),
    [categories, type],
  );
  const { data: telegramChannels } = useQuery({
    queryKey: ["telegram-channels", "select", "transactions-modal"],
    queryFn: () => telegramChannelsApi.select(),
    enabled: open,
  });
  const selectedCategory = useMemo(
    () => availableCategories.find((category) => category.id === categoryId),
    [availableCategories, categoryId],
  );
  const categoryPurpose = transactionCategoryPurpose(selectedCategory);
  const isInvestment = categoryPurpose === "investment";
  const requiresMember = isInvestment || categoryPurpose === "salary";
  const isBuyChannels = categoryPurpose === "buy-channels";
  const isAdvertisingExpense = categoryPurpose === "advertising-expense";
  const isChannelAdvertisingRevenue =
    categoryPurpose === "channel-advertising-revenue";
  const requiresTelegramChannel = isBuyChannels || isChannelAdvertisingRevenue;
  const showsTelegramChannel =
    isBuyChannels || isAdvertisingExpense || isChannelAdvertisingRevenue;
  const ownChannels = useMemo(
    () =>
      (telegramChannels ?? []).filter((channel) => channel.isActive !== false),
    [telegramChannels],
  );
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === accountId),
    [accounts, accountId],
  );

  // A draft needs no categories, so their arrival must not wipe what is typed by then.
  const categoriesForDefaults = draft ? undefined : categories;
  useEffect(() => {
    if (!open) return;
    lastAutoMemberIdRef.current = "";
    reset(transactionDefaults(initial, categoriesForDefaults, initialType, draft));
  }, [open, initial, initialType, draft, categoriesForDefaults, reset]);

  useEffect(() => {
    if (!requiresMember) {
      lastAutoMemberIdRef.current = "";
      setValue("memberId", "");
    }
  }, [requiresMember, setValue]);

  useEffect(() => {
    if (!showsTelegramChannel) setValue("telegramChannelId", "");
  }, [showsTelegramChannel, setValue]);

  useEffect(() => {
    if (!requiresMember) return;
    const autoMemberId = selectedAccount?.assignedMemberId ?? "";
    const currentMemberId = getValues("memberId") ?? "";
    const lastAutoMemberId = lastAutoMemberIdRef.current;

    if (!autoMemberId) {
      if (currentMemberId && currentMemberId === lastAutoMemberId) {
        setValue("memberId", "");
      }
      lastAutoMemberIdRef.current = "";
      return;
    }
    if (!currentMemberId || currentMemberId === lastAutoMemberId) {
      setValue("memberId", autoMemberId, {
        shouldDirty: true,
        shouldValidate: true,
      });
      lastAutoMemberIdRef.current = autoMemberId;
    }
  }, [getValues, requiresMember, selectedAccount, setValue]);

  useEffect(() => {
    const selected = getValues("categoryId");
    if (!selected || categories === undefined) return;
    if (!availableCategories.some((category) => category.id === selected)) {
      setValue("categoryId", "");
      setValue("memberId", "");
    }
  }, [availableCategories, categories, getValues, setValue]);

  return {
    formId, register, handleSubmit, watch, setValue, getValues, control, errors, type, accountId, categoryId, memberId,
    telegramChannelId, availableCategories, isInvestment, requiresMember, ownChannels,
    isChannelAdvertisingRevenue, requiresTelegramChannel, showsTelegramChannel,
  };
}

export function InternalTransactionModal(props: TransactionModalProps) {
  const tx = useUiText();
  const { open, onClose, onSubmit, title, accounts, members, initial, saving = false } = props;
  const {
    formId, register, handleSubmit, watch, setValue, errors, type, accountId, categoryId, memberId,
    telegramChannelId, availableCategories, isInvestment, requiresMember, ownChannels,
    isChannelAdvertisingRevenue, requiresTelegramChannel, showsTelegramChannel,
  } = useTransactionForm(props);
  const [iconPending, setIconPending] = useState(false);
  const i18n = useOptionalI18n();
  const categoryLabel = i18n ? categoryNames(availableCategories, i18n.t) : (category: TransactionCategory) => category.name;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="xs"
      loading={saving}
      footer={<ModalActions formId={formId} onClose={onClose} saving={saving} disabled={iconPending} />}
    >
      <form id={formId} className="space-y-3" onSubmit={handleSubmit(onSubmit)}>
        <IconPicker
          iconId={watch("iconId") ?? null}
          icon={initial?.iconPresentation}
          onPendingChange={setIconPending}
          onChange={(iconId) =>
            setValue("iconId", iconId, {
              shouldDirty: true,
              shouldValidate: true,
            })
          }
        />
        <div
          className="grid gap-3 md:grid-cols-2"
          data-testid="transaction-primary-fields"
        >
          <div data-transaction-field="type">
            <FormField label={tx("Type")}>
              <Select
                {...register("type")}
                value={type}
                onChange={(event) =>
                  setValue(
                    "type",
                    event.target.value as InternalTransactionValues["type"],
                    {
                      shouldDirty: true,
                      shouldValidate: true,
                    },
                  )
                }
              >
                <option value="income">{tx("Income")}</option>
                <option value="expense">{tx("Expense")}</option>
              </Select>
            </FormField>
          </div>
          <div data-transaction-field="category">
            <FormField
              label={tx("Category")}
              required
              error={errors.categoryId ? tx("Required field") : undefined}
            >
              <Select
                {...register("categoryId", { required: true })}
                value={categoryId}
                onChange={(event) =>
                  setValue("categoryId", event.target.value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              >
                <option value="" disabled hidden>
                  {tx("Select category")}
                </option>
                {availableCategories.map((category) => (
                  <option
                    key={category.id}
                    value={category.id}
                    {...entityOptionIcon(category)}
                  >
                    {categoryLabel(category)}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div data-transaction-field="account">
            <FormField
              label={tx("Account")}
              required
              error={errors.accountId ? tx("Required field") : undefined}
            >
              <Select
                {...register("accountId", { required: true })}
                value={accountId}
                onChange={(event) =>
                  setValue("accountId", event.target.value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              >
                <option value="" disabled hidden>
                  {tx("Select account")}
                </option>
                {accounts.map((account) => (
                  <option
                    key={account.id}
                    value={account.id}
                    {...entityOptionIcon(account)}
                  >
                    {accountDisplayName(account)} ({currencyLabel(account.currency)})
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div data-transaction-field="amount">
            <FormField label={tx("Amount")}>
              <CurrencyAmountInput
                type="number"
                step="0.01"
                currency={accounts.find((account) => account.id === accountId)?.currency}
                {...register("amount", { valueAsNumber: true })}
              />
            </FormField>
          </div>
          {requiresMember ? (
            <div className="md:col-span-2" data-transaction-field="member">
              <FormField
                label={isInvestment ? tx("Investor") : tx("Member")}
                required
                error={errors.memberId ? tx("Required field") : undefined}
              >
                <Select
                  {...register("memberId", { required: true })}
                  value={memberId}
                  onChange={(event) =>
                    setValue("memberId", event.target.value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                >
                  <option value="" disabled hidden>
                    {isInvestment ? tx("Select investor") : tx("Select member")}
                  </option>
                  {members.map((member) => (
                    <option
                      key={member.id}
                      value={member.id}
                      {...memberOptionIcon(member)}
                    >
                      {member.user.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
          ) : null}
          {showsTelegramChannel ? (
            <div className="md:col-span-2" data-transaction-field="channel">
              <FormField
                label={
                  isChannelAdvertisingRevenue ? tx("Revenue channel") : tx("Channel")
                }
                required={requiresTelegramChannel}
                error={errors.telegramChannelId ? tx("Required field") : undefined}
              >
                <Select
                  {...register("telegramChannelId", {
                    validate: (value) =>
                      !requiresTelegramChannel || Boolean(value) || "required",
                  })}
                  value={telegramChannelId}
                  onChange={(event) =>
                    setValue("telegramChannelId", event.target.value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                >
                  <option value="">{tx("No channel")}</option>
                  {ownChannels.map((channel) => (
                    <option
                      key={channel.id}
                      value={channel.id}
                      {...channelOptionIcon(channel)}
                    >
                      {channel.title}
                      {channel.username ? ` (@${channel.username})` : ""}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
          ) : null}
        </div>
        <FormField label={tx("Description")}>
          <Input {...register("description")} />
        </FormField>
        <FormField
          label={tx("Date")}
          required
          error={errors.date ? tx("Required field") : undefined}
        >
          <DateInput
            {...register("date", { required: true })}
            value={watch("date")}
          />
        </FormField>
      </form>
    </Modal>
  );
}
