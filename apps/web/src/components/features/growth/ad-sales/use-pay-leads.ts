import { useCallback, useState } from "react";
import { isAxiosError } from "axios";
import { flushSync } from "react-dom";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";
import { accountKeys } from "@/lib/query-keys";
import { accountsApi, apiErrorMessage, telegramAdSalesApi } from "@/lib/api";
import { invalidateCrmPurchasesForSales, invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { automaticLeadsPrice, buildPayLeadsPayload, localDateKey, localTimeKey, payLeadsFingerprint, payLeadsSummary, resolvePaidAt } from "./pay-leads-model";

type Form = {
  accountId: string;
  paidDate: string;
  paidTime: string;
  unitPrice: string;
  automaticPrice: string;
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
    automaticPrice: typeof v.automaticPrice === "string" ? v.automaticPrice : "",
    counts: strings(v.counts),
    attempts: strings(v.attempts),
  };
}

/** Accounts and leads deals that can take a payment, for the windows of both designs. */
export function usePayableLeads() {
  const accounts = useQuery({
    queryKey: accountKeys.accounts(),
    queryFn: accountsApi.list,
    staleTime: 60_000,
  });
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
  return {
    active: (accounts.data ?? []).filter((account) => account.isActive),
    sales: unpaid.data ?? [],
    failed: accounts.isError || unpaid.isError,
    loading: accounts.isLoading || unpaid.isLoading,
    refresh: unpaid.refetch,
  };
}

const isConflict = (error: unknown) => isAxiosError(error) && error.response?.status === 409;

/** Sends one payment and refreshes everything counted from it. */
export function useRecordPayLeads() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const action = useModalAction();
  /** "changed": the server recorded nothing because the deals differ from what was sent. */
  const record = async (payload: Parameters<typeof telegramAdSalesApi.payLeads>[0], changedMessage?: string) => {
    const result = await action.run(
      async () => {
        await telegramAdSalesApi.payLeads(payload);
        await invalidateCrmPurchasesForSales(queryClient, payload.sales.map(({ saleId }) => saleId), payload.advertiserId).catch(() => undefined);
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
      { successMessage: t("adSale.paymentSaved"),
        errorMessage: changedMessage ? (error) => isConflict(error) ? changedMessage : apiErrorMessage(error) : undefined },
    );
    if (result.status === "success") return "saved" as const;
    return result.status === "error" && isConflict(result.error) ? "changed" as const : "failed" as const;
  };
  return { record, pending: action.pending };
}

/** Form, drafts and the one request of the classic «Оплатили заявки». */
export function usePayLeads(onClose: () => void) {
  const { t } = useI18n();
  const { active, sales, failed, loading } = usePayableLeads();
  const { record, pending } = useRecordPayLeads();
  const initial = useCallback(
    (): Form => ({
      accountId: "",
      paidDate: localDateKey(new Date()),
      paidTime: localTimeKey(new Date()),
      unitPrice: "",
      automaticPrice: "",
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
  const deals = sales.filter(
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
    if (await record(buildPayLeadsPayload({ accountId, currency, paidAt, unitPrice, counts: scoped, idempotencyKey })) === "saved") {
      drafts.clearCurrentDraft();
      onClose();
    }
  };
  const setCount = (saleId: string, count: string) => {
    const nextCounts = { ...counts, [saleId]: count };
    const automatic = !unitPrice || unitPrice === form.automaticPrice;
    const price = automaticLeadsPrice(sales, currency, nextCounts);
    setForm((f) => ({ ...f, counts: { ...f.counts, [saleId]: count }, ...(automatic ? { unitPrice: price, automaticPrice: price } : {}) }));
  };
  const patch = (next: Partial<Omit<Form, "counts" | "attempts">>) => {
    setForm((f) => {
      const newCurrency = active.find((account) => account.id === next.accountId)?.currency ?? "";
      const price = next.accountId !== undefined && (!f.unitPrice || f.unitPrice === f.automaticPrice)
        ? automaticLeadsPrice(sales, newCurrency, f.counts) : null;
      return { ...f, ...next, ...(price !== null ? { unitPrice: price, automaticPrice: price } : {}), ...(next.unitPrice !== undefined ? { automaticPrice: "" } : {}) };
    });
  };
  return {
    form, patch, setCount, accountId, currency, active, deals, summary, paidAt, drafts, submit,
    pending, failed, loading,
    disabled: summary.invalid || !currency || !paidAt || failed,
  };
}
