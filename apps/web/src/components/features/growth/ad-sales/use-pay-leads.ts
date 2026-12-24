import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";
import { accountKeys } from "@/lib/query-keys";
import { accountsApi, telegramAdSalesApi } from "@/lib/api";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { buildPayLeadsPayload, localDateKey, localTimeKey, payLeadsFingerprint, payLeadsSummary, resolvePaidAt } from "./pay-leads-model";

type Form = {
  accountId: string;
  paidDate: string;
  paidTime: string;
  unitPrice: string;
  counts: Record<string, string>;
  /** Idempotency key of every payment sent from this form and not confirmed yet, by what it asked for. */
  attempts: Record<string, string>;
};

const strings = (value: unknown) => Object.fromEntries(
  Object.entries(value && typeof value === "object" ? value : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
);

function normalizeForm(value: unknown, fallback: Form): Form {
  if (!value || typeof value !== "object") return fallback;
  const v = value as Partial<Form>;
  return {
    accountId:
      typeof v.accountId === "string" ? v.accountId : fallback.accountId,
    paidDate: typeof v.paidDate === "string" ? v.paidDate : fallback.paidDate,
    paidTime: typeof v.paidTime === "string" ? v.paidTime : fallback.paidTime,
    unitPrice: typeof v.unitPrice === "string" ? v.unitPrice : "",
    counts: strings(v.counts),
    attempts: strings(v.attempts),
  };
}

/** Form, drafts and the one request of «Оплатили заявки», shared by both designs. */
export function usePayLeads(onClose: () => void) {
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
      attempts: {},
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
  // One key per payment: a double click or a retry of the same form sends the same key, so the
  // server records the receipt once; an edited form gets a new key. The keys live in the draft,
  // saved before the request: a payment with an unknown outcome is repeated safely after reopening.
  const submit = async () => {
    if (!paidAt) return;
    const fingerprint = payLeadsFingerprint(accountId, currency, unitPrice, scoped);
    const idempotencyKey = form.attempts[fingerprint] ?? crypto.randomUUID();
    if (!form.attempts[fingerprint])
      flushSync(() => setForm((f) => ({ ...f, attempts: { ...f.attempts, [fingerprint]: idempotencyKey } })));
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
  const setCount = (saleId: string, count: string) =>
    setForm((f) => ({ ...f, counts: { ...f.counts, [saleId]: count } }));
  const patch = (next: Partial<Omit<Form, "counts" | "attempts">>) => setForm((f) => ({ ...f, ...next }));
  return {
    form, patch, setCount, accountId, currency, active, deals, summary, paidAt, drafts, submit,
    pending: action.pending,
    failed: accounts.isError || unpaid.isError,
    loading: accounts.isLoading || unpaid.isLoading,
    disabled: summary.invalid || !currency || !paidAt || unpaid.isError || accounts.isError,
  };
}
