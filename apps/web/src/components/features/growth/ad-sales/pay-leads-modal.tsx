"use client";

import { useCallback, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal, Input, Select } from "@/components/ui/primitives";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useModalAction } from "@/hooks/use-modal-action";
import { telegramAdSalesApi, type Account } from "@/lib/api";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { adSaleClientLabel } from "./ad-sales-sales-tab";
import { buildPayLeadsPayload, payLeadsSummary } from "./pay-leads-model";

type Form = {
  accountId: string;
  paidAt: string;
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
    paidAt: typeof v.paidAt === "string" ? v.paidAt : fallback.paidAt,
    unitPrice: typeof v.unitPrice === "string" ? v.unitPrice : "",
    counts,
  };
}

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** «Оплатили заявки»: one price per lead, a count per unpaid lead deal, one receipt per deal. */
export function PayLeadsModal({
  accounts,
  onClose,
}: {
  accounts: Account[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const action = useModalAction();
  const active = accounts.filter((account) => account.isActive);
  const initial = useCallback(
    (): Form => ({
      accountId: active[0]?.id ?? "",
      paidAt: localNow(),
      unitPrice: "",
      counts: {},
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts],
  );
  const [form, setForm] = useState<Form>(initial);
  const { accountId, paidAt, unitPrice, counts } = form;
  const normalize = useCallback(
    (value: unknown) => normalizeForm(value, initial()),
    [initial],
  );
  const workspaceId = selectedWorkspaceDraftScope();
  const drafts = useWorkspaceModalDrafts<Form>({
    namespace: "ad-sales:pay-leads",
    workspaceId,
    schemaVersion: 1,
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
      title: "Unfinished leads payment",
      subtitle: value.unitPrice ? `Price ${value.unitPrice}` : undefined,
    }),
  });
  const currency = active.find((a) => a.id === accountId)?.currency ?? "";
  const unpaid = useQuery({
    queryKey: ["telegram-ad-sales", "unpaid-leads"],
    queryFn: async () => {
      const items: TelegramAdSaleListItem[] = [];
      for (let page = 1; page <= 50; page += 1) {
        const result = await telegramAdSalesApi.listSalesPage({
          unpaidLeads: "true",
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
  const submit = async () => {
    const result = await action.run(
      async () => {
        await telegramAdSalesApi.payLeads(
          buildPayLeadsPayload({
            accountId,
            currency,
            paidAt: new Date(paidAt).toISOString(),
            unitPrice,
            counts: scoped,
          }),
        );
        await invalidateTelegramAdSalesDerivedQueries(queryClient, {
          analytics: true,
          finance: true,
          recognition: true,
        });
        await queryClient.invalidateQueries({
          queryKey: ["telegram-ad-sales"],
        });
      },
      { successMessage: "Payment recorded." },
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
      title="Leads paid"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span
            className="text-sm text-neutral-300"
            data-testid="pay-leads-total"
          >
            {summary.quantity} × {unitPrice || "0"} = {summary.total} {currency}
          </span>
          <Button
            type="button"
            loading={action.pending}
            disabled={summary.invalid || !accountId}
            onClick={() => void submit()}
          >
            Record payment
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              aria-label="Account"
              value={accountId}
              onChange={(event) =>
                setForm((f) => ({ ...f, accountId: event.target.value }))
              }
            >
              {active.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} ({account.currency})
                </option>
              ))}
            </Select>
            <Input
              type="datetime-local"
              aria-label="Payment date"
              value={paidAt}
              onChange={(event) =>
                setForm((f) => ({ ...f, paidAt: event.target.value }))
              }
            />
            <Input
              inputMode="decimal"
              aria-label="Price per lead"
              placeholder={`Price per lead${currency ? `, ${currency}` : ""}`}
              value={unitPrice}
              onChange={(event) =>
                setForm((f) => ({ ...f, unitPrice: event.target.value }))
              }
            />
          </div>
          <ul className="mt-4 space-y-2">
            {deals.map((sale) => (
              <li
                key={sale.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3"
              >
                <span className="truncate text-sm text-white">
                  {adSaleClientLabel(sale)}
                </span>
                <Input
                  inputMode="numeric"
                  aria-label={`Leads: ${adSaleClientLabel(sale)}`}
                  placeholder="Leads"
                  className="w-28"
                  value={counts[sale.id] ?? ""}
                  onChange={(event) =>
                    setForm((f) => ({
                      ...f,
                      counts: { ...f.counts, [sale.id]: event.target.value },
                    }))
                  }
                />
              </li>
            ))}
            {!unpaid.isLoading && deals.length === 0 ? (
              <li className="text-sm text-neutral-500">
                No unpaid lead deals in {currency || "this currency"}.
              </li>
            ) : null}
          </ul>
        </>
      )}
    </Modal>
  );
}
