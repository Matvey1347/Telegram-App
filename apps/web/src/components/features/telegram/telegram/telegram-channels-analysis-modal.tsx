"use client";

import { useEffect, useEffectEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { MemberSelect } from "@/components/features/workspace/member-select";
import {
  type TelegramChannel,
  type TelegramChannelAdAnalysis,
  type TelegramChannelAdAnalysisPayload,
} from "@/lib/api";
import {
  Button,
  DateInput,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatLocalDate } from "./telegram-channels-workspace-utils";
import { useUiText } from "@/i18n/ui-text";

/** "" → no price, anything that is not a non-negative amount → NaN (blocks submit). */
function parsePrice(raw: unknown) {
  if (raw == null) return undefined;
  const text = String(raw).replace(/\s/gu, "").replace(",", ".");
  if (text === "") return undefined;
  return /^(\d+\.?\d*|\.\d+)$/u.test(text) ? Number(text) : Number.NaN;
}

export type AdAnalysisFormValues = {
  price?: number;
  currency?: string;
  analyzedAt: string;
  status: "APPROVED" | "REJECTED";
  notes?: string;
  assignedMemberId?: string | null;
};
export function AdAnalysisModal({
  open,
  channel,
  analysis,
  currencies,
  isSubmitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  channel?: TelegramChannel;
  analysis?: TelegramChannelAdAnalysis;
  currencies: string[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: TelegramChannelAdAnalysisPayload) => void;
}) {
  const tx = useUiText();
  const ru = useOptionalI18n()?.locale === "ru";
  const {
    register,
    handleSubmit,
    reset,
    control,
    setValue,
    watch,
    formState: { errors },
  } = useForm<AdAnalysisFormValues>();
  const displayCurrency = useFinanceValuationCurrency();
  // An open form keeps what was typed when the display currency changes in another tab.
  const startCurrency = useEffectEvent(() =>
    (analysis?.price == null ? displayCurrency : undefined) || analysis?.currency || "");
  useEffect(() => {
    if (!open) return;
    const existingStatus =
      analysis?.status === "REJECTED" ? "REJECTED" : "APPROVED";
    reset({
      price: analysis?.price == null ? undefined : Number(analysis.price),
      currency: startCurrency(),
      analyzedAt: analysis?.analyzedAt
        ? formatLocalDate(analysis.analyzedAt)
        : formatLocalDate(new Date()),
      status: existingStatus,
      notes: analysis?.notes || "",
      assignedMemberId: analysis?.assignedMemberId,
    });
  }, [analysis, open, reset]);
  const currencyOptions = Array.from(
    new Set([displayCurrency, analysis?.currency, ...currencies].filter(Boolean) as string[]),
  ).sort();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={analysis
        ? tx("Edit analysis {title}", { title: channel?.title || tx("channel") })
        : tx("Analyze {title}", { title: channel?.title || tx("channel") })}
      allowOverflow
      loading={isSubmitting}
    >
      <form
        className="space-y-4"
        onSubmit={handleSubmit((values) =>
          onSubmit({
            ...values,
            currency: values.currency?.toUpperCase() || undefined,
            postLimit: 20,
          }),
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            label={tx("Price")}
            error={
              errors.price
                ? ru
                  ? "Введите число не меньше 0, например 1500,50"
                  : "Enter a number of 0 or more, for example 1500.50"
                : undefined
            }
          >
            <CurrencyAmountInput
              currency={watch("currency")?.toUpperCase()}
              currencies={currencyOptions}
              currencyLabel={tx("Currency")}
              onCurrencyChange={(value) =>
                setValue("currency", value, { shouldDirty: true })
              }
              inputMode="decimal"
              {...register("price", {
                setValueAs: parsePrice,
                validate: (price) => price === undefined || Number.isFinite(price),
              })}
            />
          </FormField>
          <FormField label={tx("Status")}>
            <Select {...register("status")}>
              <option value="APPROVED" className="text-emerald-300">
                {tx("Approved")}
              </option>
              <option value="REJECTED" className="text-rose-300">
                {tx("Rejected")}
              </option>
            </Select>
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            label={tx("Date")}
            required
            error={errors.analyzedAt ? tx("Date is required") : undefined}
          >
            <Controller
              name="analyzedAt"
              control={control}
              rules={{ required: true }}
              render={({ field }) => (
                <DateInput
                  name={field.name}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChange={field.onChange}
                  placeholder={tx("Select date")}
                />
              )}
            />
          </FormField>
          <FormField label={tx("Member")}>
            <MemberSelect
              value={watch("assignedMemberId")}
              onChange={(assignedMemberId) =>
                setValue("assignedMemberId", assignedMemberId || null)
              }
              defaultToCurrent={!analysis}
            />
          </FormField>
        </div>
        <FormField label={tx("Notes")}>
          <Textarea rows={3} {...register("notes")} />
        </FormField>
        <p className="text-xs text-slate-500">
          {tx("Average views, reactions, forwards and CPM are calculated from the latest 20 Telegram posts.")}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" loading={isSubmitting}>
            {tx("Save analysis")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
