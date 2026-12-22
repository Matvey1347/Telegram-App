"use client";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";

import { useCallback, useRef, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, CustomSelect, DateInput, FormField, Modal, Input, TimeInput } from "@/components/ui/primitives";
import { Checkbox } from "@/components/ui/checkbox";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";
import { accountKeys } from "@/lib/query-keys";
import { accountsApi, telegramAdSalesApi } from "@/lib/api";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { adSaleClientLabel } from "./ad-sales-sales-tab";
import { buildPayLeadsPayload, localDateKey, localTimeKey, payLeadsSummary, resolvePaidAt } from "./pay-leads-model";

type Form = {
  accountId: string;
  paidDate: string;
  paidTime: string;
  unitPrice: string;
  counts: Record<string, string>;
};

function normalizeForm(value: unknown, fallback: Form): Form {
  if (!value || typeof value !== "object") return fallback;
  const v = value as Partial<Form>;
  const counts: Record<string, string> = {};
  for (const [id, raw] of Object.entries(v.counts ?? {}))
    if (typeof raw === "string") counts[id] = raw;
  return {
    accountId:
      typeof v.accountId === "string" ? v.accountId : fallback.accountId,
    paidDate: typeof v.paidDate === "string" ? v.paidDate : fallback.paidDate,
    paidTime: typeof v.paidTime === "string" ? v.paidTime : fallback.paidTime,
    unitPrice: typeof v.unitPrice === "string" ? v.unitPrice : "",
    counts,
  };
}

/** «Оплатили заявки»: one price per lead, a count per unpaid lead deal, one receipt per deal. */
export function PayLeadsModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const accounts = useQuery({
    queryKey: accountKeys.accounts(),
    queryFn: accountsApi.list,
    staleTime: 60_000,
  });
  const queryClient = useQueryClient();
  const action = useModalAction();
  const active = (accounts.data ?? []).filter((account) => account.isActive);
  const initial = useCallback(
    (): Form => ({
      accountId: "",
      paidDate: localDateKey(new Date()),
      paidTime: localTimeKey(new Date()),
      unitPrice: "",
      counts: {},
    }),
    [],
  );
  const [form, setForm] = useState<Form>(initial);
  const { paidDate, paidTime, unitPrice, counts } = form;
  const accountId = form.accountId || active[0]?.id || "";
  const normalize = useCallback(
    (value: unknown) => normalizeForm(value, initial()),
    [initial],
  );
  const workspaceId = selectedWorkspaceDraftScope();
  const drafts = useWorkspaceModalDrafts<Form>({
    namespace: "ad-sales:pay-leads",
    workspaceId,
    schemaVersion: 2,
    open: true,
    enabled: true,
    value: form,
    createInitialValue: initial,
    normalize,
    onRestore: setForm,
    isMeaningful: (value) =>
      value.unitPrice.trim() !== "" ||
      Object.values(value.counts).some((count) => count.trim() !== ""),
    previewFor: (value) => ({
      title: t("adSale.unfinished"),
      subtitle: value.unitPrice ? t("adSale.draftPrice", { price: value.unitPrice }) : undefined,
    }),
  });
  const currency = active.find((a) => a.id === accountId)?.currency ?? "";
  const unpaid = useQuery({
    queryKey: ["telegram-ad-sales", "payable-leads"],
    queryFn: async () => {
      const items: TelegramAdSaleListItem[] = [];
      for (let page = 1; page <= 50; page += 1) {
        const result = await telegramAdSalesApi.listSalesPage({
          payableLeads: "true",
          page,
          pageSize: 100,
        });
        items.push(...result.items);
        if (!result.pagination?.hasNextPage) break;
      }
      return items;
    },
    staleTime: 0,
  });
  const deals = (unpaid.data ?? []).filter(
    (sale) => sale.settlementCurrency === currency,
  );
  const dealIds = new Set(deals.map((sale) => sale.id));
  const scoped = Object.fromEntries(
    Object.entries(counts).filter(([id]) => dealIds.has(id)),
  );
  const summary = payLeadsSummary(unitPrice, scoped);
  const paidAt = resolvePaidAt(paidDate, paidTime);
  // One key per submit attempt: a double click or a retry of the same form sends the
  // same key, so the server records the receipt once; an edited form gets a new key.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const submit = async () => {
    if (!paidAt) return;
    const fingerprint = JSON.stringify([accountId, currency, unitPrice, scoped]);
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: crypto.randomUUID() };
    const idempotencyKey = attempt.current.key;
    const result = await action.run(
      async () => {
        await telegramAdSalesApi.payLeads(
          buildPayLeadsPayload({
            accountId,
            currency,
            paidAt,
            unitPrice,
            counts: scoped,
            idempotencyKey,
          }),
        );
        await invalidateTelegramAdSalesDerivedQueries(queryClient, {
          availability: true,
          analytics: true,
          finance: true,
          recognition: true,
        });
        await queryClient.invalidateQueries({
          queryKey: ["telegram-ad-sales"],
        });
      },
      { successMessage: t("adSale.paymentSaved") },
    );
    if (result.status === "success") {
      drafts.clearCurrentDraft();
      onClose();
    }
  };
  return (
    <Modal
      open
      loading={action.pending}
      onClose={onClose}
      title={t("adSale.payLeads")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            className="text-sm text-neutral-300"
            data-testid="pay-leads-total"
          >
            {summary.quantity} × {unitPrice || "0"} = {summary.total} {currency}
          </span>
          <Button
            type="button"
            loading={action.pending}
            disabled={summary.invalid || !currency || !paidAt || unpaid.isError || accounts.isError}
            onClick={() => void submit()}
          >
            {t("adSale.recordPayment")}
          </Button>
        </div>
      }
    >
      {drafts.pendingDrafts.length ? (
        <ModalDraftPicker
          drafts={drafts.pendingDrafts}
          onContinue={drafts.continueDraft}
          onDelete={drafts.deleteDraft}
          onCreateNew={drafts.createNewDraft}
        />
      ) : (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 [&>*]:min-w-0 [&_button]:max-w-full">
            <FormField label={t("adSale.account")} required>
              <CustomSelect
                ariaLabel={t("adSale.account")}
                value={accountId}
                onChange={(next) => setForm((f) => ({ ...f, accountId: next }))}
                placeholder={t("adSale.account")}
                options={active.map((account) => ({
                  value: account.id,
                  label: `${accountDisplayName(account)} (${account.currency})`,
                  iconUrl: account.iconPresentation?.type === "image" ? account.iconPresentation.url : undefined,
                  iconEmoji: account.iconPresentation?.type === "unicode" ? account.iconPresentation.value : undefined,
                  iconFallback: account.name,
                }))}
              />
            </FormField>
            <FormField label={`${t("adSale.pricePerLead")}${currency ? `, ${currency}` : ""}`} required>
              <CurrencyAmountInput
                currency={currency}
                inputMode="decimal"
                aria-label={t("adSale.pricePerLead")}
                value={unitPrice}
                onChange={(event) => setForm((f) => ({ ...f, unitPrice: event.target.value }))}
              />
            </FormField>
          </div>
          <p className="mt-3 text-sm text-neutral-400">{t("adSale.paymentHint")} {t("adSale.topUpHint")}</p>
          <ul className="mt-4 space-y-2">
            {deals.map((sale) => (
              <li
                key={sale.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3"
              >
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm text-white">
                  <Checkbox
                    checked={Boolean(counts[sale.id]?.trim())}
                    onChange={(event) => {
                      const count = event.target.checked ? "1" : "";
                      setForm((f) => ({ ...f, counts: { ...f.counts, [sale.id]: count } }));
                    }}
                  />
                  <span className="min-w-0 break-words">
                    {adSaleClientLabel(sale)}
                    {Number(sale.totalPaidAmount || 0) > 0 ? (
                      <span className="mt-0.5 block text-xs text-neutral-400">{t("adSale.paidBefore")}</span>
                    ) : null}
                  </span>
                </label>
                <div className="w-24 shrink-0">
                  <Input
                    inputMode="numeric"
                    aria-label={`${t("adSale.leads")}: ${adSaleClientLabel(sale)}`}
                    placeholder={t("adSale.leads")}
                    value={counts[sale.id] ?? ""}
                    onChange={(event) =>
                      setForm((f) => ({
                        ...f,
                        counts: { ...f.counts, [sale.id]: event.target.value },
                      }))
                    }
                  />
                </div>
              </li>
            ))}
            {accounts.isError || unpaid.isError ? (
              <li role="alert">{t("adSale.paymentError")}</li>
            ) : accounts.isLoading || unpaid.isLoading ? (
              <li role="status">{t("common.loading")}</li>
            ) : !active.length ? (
              <li>{t("adSale.noAccount")}</li>
            ) : !deals.length ? (
              <li>{t("adSale.noLeads", { currency })}</li>
            ) : null}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-3 [&>*]:min-w-0" data-testid="pay-leads-paid-at">
            <FormField label={t("adSale.paidDate")}>
              <DateInput
                aria-label={t("adSale.paidDate")}
                value={paidDate}
                onChange={(event) => setForm((f) => ({ ...f, paidDate: event.target.value }))}
              />
            </FormField>
            <FormField label={t("adSale.paidTime")} error={paidAt ? undefined : t("adSale.paidTimeInvalid")}>
              <TimeInput
                aria-label={t("adSale.paidTime")}
                value={paidTime}
                onChange={(event) => setForm((f) => ({ ...f, paidTime: event.target.value }))}
              />
            </FormField>
          </div>
          <p className="mt-1 text-xs text-neutral-500">{t("adSale.paidDateDefault")}</p>
        </>
      )}
    </Modal>
  );
}
