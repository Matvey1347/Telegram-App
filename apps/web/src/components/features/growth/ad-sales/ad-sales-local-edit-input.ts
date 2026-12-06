import type { ComponentProps } from "react";
import {
  TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT,
  type TelegramAdSale,
  type TelegramAdSaleDescription,
  type TelegramAdSaleLocalEditReceiptRequest,
  type TelegramAdSalePayment,
  type TelegramAdSalePaymentNoteBaseline,
} from "@telegram-system/shared";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";

export type LocalEditInput = Omit<TelegramAdSaleLocalEditReceiptRequest, "clientCommandId">;
export type LocalPaymentDraft = {
  id: string;
  accountId: string;
  amount: string;
  currency: string;
  effectiveCurrency: string;
  paidAt: string | null;
  notes: string;
  allocations: Array<{ placementId: string; amount: string }>;
};

type SaveDraft = Parameters<ComponentProps<typeof SaleDetailsModal>["onSave"]>[1];
const returns = new Set(["UNSPECIFIED", "GOOD", "POOR"]);
const origins = new Set([
  "DIRECT",
  "DIRECT_EXTERNAL",
  "REPEAT",
  "ADSELL_IO",
  "COLLABORATOR_PRO",
  "TELEGA_IO",
]);
const byId = <T>(rows: T[], id: (row: T) => string) =>
  [...rows].sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0));
const validDate = (date: unknown): date is string =>
  typeof date === "string" && Number.isFinite(Date.parse(date));
const sameDate = (a: unknown, b: unknown) =>
  validDate(a) && validDate(b) && Date.parse(a) === Date.parse(b);
const normalizedNote = (v: string | null | undefined) => v?.trim() || null;
const invalid = () =>
  new Error("Reload the latest deal before editing descriptive fields and payment notes.");

/** Canonical unsigned decimal text, never floating-point equality. */
export function exactDecimal(value: unknown): string {
  if (typeof value !== "string" || value.length > 128) throw invalid();
  const text = value.trim().replace(/^\.(?=\d)/, "0.");
  const match = /^(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text);
  if (!match) throw invalid();
  const [, whole, fraction = "", exponent = "0"] = match;
  const position = whole.length + Number(exponent);
  const digits = whole + fraction;
  if (Math.abs(position) > 128) throw invalid();
  const left = position <= 0 ? "0" : digits.slice(0, position).padEnd(position, "0");
  const right = position <= 0 ? "0".repeat(-position) + digits : digits.slice(position);
  const integer = left.replace(/^0+(?=\d)/, "");
  const decimal = right.replace(/0+$/, "");
  if (integer.length > 35 || decimal.length > 30) throw invalid();
  return decimal ? `${integer}.${decimal}` : integer;
}

function allocationBaseline(payment: TelegramAdSalePayment) {
  if (!Array.isArray(payment.allocations) || payment.allocations.length > 100) throw invalid();
  const allocations = byId(
    payment.allocations.map((a) => {
      if (
        !a.telegramAdSalePlacementId ||
        typeof a.currency !== "string" ||
        !/^[A-Z]{3}$/.test(a.currency)
      )
        throw invalid();
      return {
        placementId: a.telegramAdSalePlacementId,
        amount: exactDecimal(a.amount),
        currency: a.currency,
        amountInPrimaryCurrency: exactDecimal(a.amountInPrimaryCurrency),
      };
    }),
    (a) => a.placementId,
  );
  if (new Set(allocations.map((a) => a.placementId)).size !== allocations.length) throw invalid();
  return allocations;
}
export function paymentNoteBaseline(
  payment: TelegramAdSalePayment,
): TelegramAdSalePaymentNoteBaseline {
  if (
    !payment.accountId ||
    !/^[A-Z]{3}$/.test(payment.currency) ||
    (payment.transactionId !== null && typeof payment.transactionId !== "string") ||
    !validDate(payment.paidAt) ||
    (payment.notes !== null && typeof payment.notes !== "string")
  )
    throw invalid();
  return {
    accountId: payment.accountId,
    transactionId: payment.transactionId,
    amount: exactDecimal(payment.amount),
    currency: payment.currency,
    amountInPrimaryCurrency: exactDecimal(payment.amountInPrimaryCurrency),
    exchangeRateToPrimary: exactDecimal(payment.exchangeRateToPrimary),
    paidAt: new Date(payment.paidAt).toISOString(),
    notes: normalizedNote(payment.notes),
    allocations: allocationBaseline(payment),
  };
}
export function descriptionBaseline(sale: TelegramAdSale): TelegramAdSaleDescription {
  const value = {
    returnType: sale.returnType ?? "UNSPECIFIED",
    returnComment: normalizedNote(sale.returnComment),
    origin: sale.origin,
  };
  if (
    !returns.has(value.returnType) ||
    !origins.has(value.origin) ||
    (value.returnComment !== null && typeof value.returnComment !== "string")
  )
    throw invalid();
  return value;
}

function financialFieldsMatch(raw: LocalPaymentDraft, payment: TelegramAdSalePayment) {
  if (
    !raw.id ||
    typeof raw.accountId !== "string" ||
    !raw.accountId ||
    typeof raw.currency !== "string" ||
    !/^[A-Z]{3}$/.test(raw.currency) ||
    typeof raw.effectiveCurrency !== "string" ||
    !/^[A-Z]{3}$/.test(raw.effectiveCurrency) ||
    typeof raw.notes !== "string"
  )
    throw invalid();
  if (
    raw.accountId !== payment.accountId ||
    raw.currency !== payment.currency ||
    raw.effectiveCurrency !== payment.currency ||
    (validDate(raw.paidAt) && validDate(payment.paidAt) && !sameDate(raw.paidAt, payment.paidAt))
  )
    return false;
  if (
    !validDate(raw.paidAt) ||
    !validDate(payment.paidAt) ||
    !Array.isArray(raw.allocations) ||
    !Array.isArray(payment.allocations)
  )
    throw invalid();
  const current = byId(
    raw.allocations.map((a) => {
      if (!a.placementId) throw invalid();
      return { placementId: a.placementId, amount: exactDecimal(a.amount) };
    }),
    (a) => a.placementId,
  );
  const original = byId(
    payment.allocations.map((a) => ({
      placementId: a.telegramAdSalePlacementId,
      amount: exactDecimal(a.amount),
    })),
    (a) => a.placementId,
  );
  if (
    new Set(current.map((a) => a.placementId)).size !== current.length ||
    new Set(original.map((a) => a.placementId)).size !== original.length
  )
    throw invalid();
  return (
    exactDecimal(raw.amount) === exactDecimal(payment.amount) &&
    JSON.stringify(current) === JSON.stringify(original)
  );
}

/** Discover only the bounded local subset. Pure-but-malformed data is rejected
 * lazily, after the rollout gate; recognized monetary/mixed changes stay legacy. */
export function localEditInput(
  sale: TelegramAdSale,
  draft: SaveDraft,
  saleChanges: Record<string, unknown>,
): (() => LocalEditInput) | null {
  if (
    draft.placements.length ||
    Object.keys(saleChanges).some((k) => !["returnType", "returnComment", "origin"].includes(k))
  )
    return null;
  const metadataChanged = Object.keys(saleChanges).length > 0;
  if (!metadataChanged && !draft.payments.length) return null;
  const raw = draft.localPaymentDrafts;
  const active = (sale.payments ?? []).filter((p) => p.status === "ACTIVE");
  const originals = new Map(active.map((p) => [p.id, p]));
  let malformed = false;
  if (!raw || raw.length !== active.length || new Set(raw.map((p) => p.id)).size !== raw.length)
    malformed = true;
  for (const row of raw ?? []) {
    const prior = originals.get(row.id);
    if (!prior) {
      malformed = true;
      continue;
    }
    try {
      if (!financialFieldsMatch(row, prior)) return null;
    } catch {
      malformed = true;
    }
  }
  return () => {
    if (malformed || !validDate(sale.updatedAt)) throw invalid();
    const expected = descriptionBaseline(sale);
    const changes = { ...saleChanges } as Partial<TelegramAdSaleDescription>;
    if (
      (changes.returnType !== undefined && !returns.has(changes.returnType)) ||
      (changes.origin !== undefined && !origins.has(changes.origin)) ||
      (changes.returnComment !== undefined &&
        changes.returnComment !== null &&
        typeof changes.returnComment !== "string")
    )
      throw invalid();
    if (changes.returnComment !== undefined)
      changes.returnComment = normalizedNote(changes.returnComment);
    if ((changes.returnComment?.length ?? 0) > 2000 || (expected.returnComment?.length ?? 0) > 2000)
      throw invalid();
    for (const key of Object.keys(changes) as Array<keyof TelegramAdSaleDescription>) {
      if (changes[key] === expected[key]) delete changes[key];
    }
    const hasMetadata = Object.keys(changes).length > 0;
    const paymentNotes = byId(
      (raw ?? [])
        .filter((p) => p.notes !== (originals.get(p.id)!.notes ?? ""))
        .map((p) => {
          const prior = originals.get(p.id)!;
          if (!validDate(prior.updatedAt) || typeof p.notes !== "string") throw invalid();
          return {
            paymentId: p.id,
            expectedUpdatedAt: prior.updatedAt,
            expected: paymentNoteBaseline(prior),
            notes: normalizedNote(p.notes),
          };
        })
        .filter((p) => p.notes !== p.expected.notes),
      (p) => p.paymentId,
    );
    if (paymentNotes.length > TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT)
      throw new Error("One edit supports at most 20 payment notes.");
    const changedIds = new Set(draft.payments.map((p) => p.id));
    if (
      changedIds.size !== draft.payments.length ||
      paymentNotes.some((p) => !changedIds.has(p.paymentId)) ||
      draft.payments.some((p) => {
        const prior = originals.get(p.id),
          source = raw?.find((row) => row.id === p.id);
        if (
          !prior ||
          !source ||
          !sameDate(p.expectedUpdatedAt, prior.updatedAt) ||
          p.accountId !== source.accountId ||
          p.currency !== source.effectiveCurrency ||
          !sameDate(p.paidAt, source.paidAt) ||
          p.amount !== Number(source.amount) ||
          p.notes !== normalizedNote(source.notes) ||
          p.allocations.length !== source.allocations.length ||
          new Set(p.allocations.map((a) => a.placementId)).size !== p.allocations.length
        )
          return true;
        return p.allocations.some(
          (a) =>
            !source.allocations.some(
              (row) => row.placementId === a.placementId && Number(row.amount) === a.amount,
            ),
        );
      })
    )
      throw invalid();
    if (!hasMetadata && !paymentNotes.length)
      throw new Error("No changed descriptive fields or payment notes.");
    return {
      expectedSaleUpdatedAt: sale.updatedAt,
      ...(hasMetadata ? { metadata: { expected, changes } } : {}),
      paymentNotes,
    };
  };
}

export function samePaymentBaseline(
  a: TelegramAdSalePaymentNoteBaseline,
  b: TelegramAdSalePaymentNoteBaseline,
) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function localEditBaseline(
  sale: TelegramAdSale,
  command: TelegramAdSaleLocalEditReceiptRequest,
): "same" | "newer" | "unknown" {
  if (
    !validDate(sale.updatedAt) ||
    Date.parse(sale.updatedAt) < Date.parse(command.expectedSaleUpdatedAt)
  )
    return "unknown";
  let newer = Date.parse(sale.updatedAt) > Date.parse(command.expectedSaleUpdatedAt);
  try {
    if (
      command.metadata &&
      !newer &&
      JSON.stringify(descriptionBaseline(sale)) !== JSON.stringify(command.metadata.expected)
    )
      return "unknown";
    const rows = new Map((sale.payments ?? []).map((p) => [p.id, p]));
    for (const item of command.paymentNotes) {
      const row = rows.get(item.paymentId);
      if (
        !row ||
        row.status !== "ACTIVE" ||
        !validDate(row.updatedAt) ||
        Date.parse(row.updatedAt) < Date.parse(item.expectedUpdatedAt)
      )
        return "unknown";
      if (Date.parse(row.updatedAt) > Date.parse(item.expectedUpdatedAt)) newer = true;
      else if (!samePaymentBaseline(paymentNoteBaseline(row), item.expected)) return "unknown";
    }
  } catch {
    return "unknown";
  }
  return newer ? "newer" : "same";
}
