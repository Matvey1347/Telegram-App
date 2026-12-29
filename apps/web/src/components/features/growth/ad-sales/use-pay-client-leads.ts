import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { DIRECT_SALE_NAME } from "./ad-sale-client-name";
import { useUiText } from "@/i18n/ui-text";
import { useI18n } from "@/providers/i18n-provider";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { localDateKey, localTimeKey, resolvePaidAt } from "./pay-leads-model";
import { agreedLine, clientKeyOf, paidAmountOf, paidBefore, payClientLeads, payingClients, type PayLine, type PayMode } from "./pay-client-leads-model";
import { usePayableLeads, useRecordPayLeads } from "./use-pay-leads";

type Form = {
  clientKey: string;
  clientName: string;
  currency: string;
  lines: Record<string, PayLine>;
  mode: PayMode;
  total: string;
  accountId: string;
  /** null: the moment of recording. */
  paidAt: { date: string; time: string } | null;
  /** Idempotency key of every payment sent from this form and not confirmed yet, by what it asked for. */
  attempts: Record<string, string>;
};

const empty: Form = { clientKey: "", clientName: "", currency: "", lines: {}, mode: "count", total: "", accountId: "", paidAt: null, attempts: {} };
const text = (value: unknown) => typeof value === "string" ? value : "";
const entries = (value: unknown) => Object.entries(value && typeof value === "object" ? value as Record<string, unknown> : {});

function normalize(value: unknown): Form {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof Form, unknown>>;
  const paidAt = v.paidAt as Form["paidAt"] | undefined;
  return {
    clientKey: text(v.clientKey), clientName: text(v.clientName), currency: text(v.currency), total: text(v.total), accountId: text(v.accountId),
    mode: v.mode === "total" ? "total" : "count",
    lines: Object.fromEntries(entries(v.lines).map(([id, line]) => {
      const { price, count, paidAmount } = (line ?? {}) as Partial<PayLine>;
      return [id, { price: text(price), count: text(count), paidAmount: typeof paidAmount === "number" ? paidAmount : 0 }];
    })),
    paidAt: paidAt && typeof paidAt === "object" ? { date: text(paidAt.date), time: text(paidAt.time) } : null,
    attempts: Object.fromEntries(entries(v.attempts).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
}

/** «Оплатили заявки» of the new design: one client, their leads deals, one payment. */
export function usePayClientLeads(onClose: () => void) {
  const { t } = useI18n();
  const tx = useUiText();
  const { active, sales, failed, loading, refresh } = usePayableLeads();
  const { record, pending } = useRecordPayLeads();
  const [form, setForm] = useState<Form>(empty);
  // The form for which the server answered that the deals are not what the window showed.
  const [refused, setRefused] = useState<Form["lines"] | null>(null);
  const patch = (next: Partial<Omit<Form, "attempts">>) => setForm(f => ({ ...f, ...next }));
  const dirty = form.clientKey !== "";
  const drafts = useWorkspaceModalDrafts<Form>({
    namespace: "ad-sales:pay-client-leads",
    workspaceId: selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    open: true,
    enabled: true,
    value: form,
    createInitialValue: useCallback(() => empty, []),
    normalize,
    onRestore: setForm,
    isMeaningful: value => value.clientKey !== "",
    previewFor: value => ({ title: t("adSale.unfinished"), subtitle: (value.clientName === DIRECT_SALE_NAME ? tx(DIRECT_SALE_NAME) : value.clientName) || undefined }),
  });

  const clients = payingClients(sales, tx), client = clients.find(item => item.key === form.clientKey);
  // Deals in different currencies are never on the screen together, so they cannot be paid together.
  const all = sales.filter(sale => clientKeyOf(sale) === form.clientKey)
    .sort((a, b) => Number(paidBefore(a)) - Number(paidBefore(b)));
  const currencies = [...new Set(all.map(sale => sale.settlementCurrency))];
  const currency = currencies.includes(form.currency) ? form.currency : currencies[0] ?? "";
  const deals = all.filter(sale => sale.settlementCurrency === currency);
  const accounts = active.filter(account => account.currency === currency);
  const accountId = (accounts.find(account => account.id === form.accountId) ?? accounts[0])?.id ?? "";
  const summary = payClientLeads(deals, form.lines, form.mode, form.total);

  const now = new Date(), shown = form.paidAt ?? { date: localDateKey(now), time: localTimeKey(now) };
  const paidAt = form.paidAt ? form.paidAt.date.trim() ? resolvePaidAt(form.paidAt.date, form.paidAt.time) : null : now.toISOString();

  // The draft keeps the stored name; the interface language is applied when it is shown.
  const chooseClient = (key: string) => patch({ clientKey: key, clientName: payingClients(sales).find(item => item.key === key)?.name ?? "", currency: "", lines: {}, total: "" });
  const setLine = (id: string, line: PayLine | null) => setForm(f => {
    const lines = { ...f.lines };
    if (line) lines[id] = line; else delete lines[id];
    return { ...f, lines };
  });
  const unpaid = deals.filter(sale => !paidBefore(sale)), allChosen = unpaid.length > 0 && unpaid.every(sale => form.lines[sale.id]);
  const toggleAll = () => setForm(f => {
    const lines = { ...f.lines };
    for (const sale of unpaid) if (allChosen) delete lines[sale.id]; else lines[sale.id] ??= agreedLine(sale);
    return { ...f, lines };
  });

  const changed = summary.chosen.some(sale => form.lines[sale.id].paidAmount !== paidAmountOf(sale));

  const submit = async () => {
    if (!paidAt || !summary.sales || !client) return;
    const totalAmount = form.mode === "total" ? summary.totalCents / 100 : undefined;
    // One key per payment, saved in the draft before the request: a double click or a retry after an
    // unknown outcome repeats it, an edited payment gets its own.
    const asked = [...summary.sales].sort((a, b) => a.saleId < b.saleId ? -1 : 1);
    const fingerprint = JSON.stringify([accountId, currency, totalAmount ?? null, asked]);
    const idempotencyKey = form.attempts[fingerprint] ?? crypto.randomUUID();
    if (!form.attempts[fingerprint])
      flushSync(() => setForm(f => ({ ...f, attempts: { ...f.attempts, [fingerprint]: idempotencyKey } })));
    setRefused(null);
    const saved = await record({ idempotencyKey, accountId, currency, paidAt, sales: summary.sales,
      ...(client.id ? { advertiserId: client.id } : {}), ...(totalAmount === undefined ? {} : { totalAmount }) },
      t("newSale.pay.refused"));
    if (saved !== "saved") {
      // Everything typed stays; the deals are read again, so the new amounts are seen before the next try.
      if (saved === "changed") setRefused(form.lines);
      return void refresh();
    }
    drafts.clearCurrentDraft();
    onClose();
  };
  return {
    form, patch, dirty, drafts, clients, client, chooseClient, currencies, currency, deals, unpaid, allChosen, toggleAll, setLine, summary, changed, refused: refused === form.lines,
    accounts, accountId, shown, paidAt, submit, pending, failed, loading, disabled: !summary.sales || !accountId || !paidAt || failed,
  };
}
