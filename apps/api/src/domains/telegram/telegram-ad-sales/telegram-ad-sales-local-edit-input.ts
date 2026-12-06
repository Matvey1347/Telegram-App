import { BadRequestException } from '@nestjs/common';
import { isISO8601 } from 'class-validator';
import {
  Prisma,
  TelegramAdSaleOrigin,
  TelegramAdSaleReturnType,
} from '@prisma/client';
import {
  TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT,
  type TelegramAdSaleDescription,
  type TelegramAdSaleLocalEditReceiptRequest,
  type TelegramAdSalePaymentNoteBaseline,
} from '@telegram-system/shared';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import { adSaleDescriptionPatch } from './telegram-ad-sale-description-patch';

const invalid = () =>
  new BadRequestException('Invalid local description or payment-note edit.');
function object(
  value: unknown,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalid();
  const row = value as Record<string, unknown>;
  if (
    required.some((key) => !(key in row)) ||
    Object.keys(row).some(
      (key) => !required.includes(key) && !optional.includes(key),
    )
  )
    throw invalid();
  return row;
}
function string(value: unknown) {
  if (typeof value !== 'string' || !value.length) throw invalid();
  return value;
}
function nullableString(value: unknown) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid();
  return value;
}
function date(value: unknown) {
  const text = string(value);
  const parsed = new Date(text);
  if (
    !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ||
    !isISO8601(text, { strict: true, strictSeparator: true }) ||
    !Number.isFinite(parsed.getTime())
  )
    throw invalid();
  return parsed.toISOString();
}
function money(value: unknown) {
  const text = string(value);
  if (text.length > 100 || !/^\d+(?:\.\d+)?$/.test(text)) throw invalid();
  return new Prisma.Decimal(text).toFixed();
}
function currency(value: unknown) {
  const text = string(value);
  if (!/^[A-Z]{3}$/.test(text)) throw invalid();
  return text;
}
const note = (value: unknown) => nullableString(value)?.trim() || null;
function description(
  value: unknown,
  partial: boolean,
): Partial<TelegramAdSaleDescription> {
  const fields = ['returnType', 'returnComment', 'origin'];
  const row = object(value, partial ? [] : fields, partial ? fields : []);
  const result: Partial<TelegramAdSaleDescription> = {};
  if ('returnType' in row) {
    if (
      !Object.values(TelegramAdSaleReturnType).includes(
        row.returnType as TelegramAdSaleReturnType,
      )
    )
      throw invalid();
    result.returnType = row.returnType as TelegramAdSaleReturnType;
  }
  if ('origin' in row) {
    if (
      !Object.values(TelegramAdSaleOrigin).includes(
        row.origin as TelegramAdSaleOrigin,
      )
    )
      throw invalid();
    result.origin = row.origin as TelegramAdSaleOrigin;
  }
  if ('returnComment' in row) {
    const comment = nullableString(row.returnComment);
    if (comment && comment.length > 2000) throw invalid();
    result.returnComment = comment?.trim() || null;
  }
  return result;
}
export function normalizePaymentNoteBaseline(
  value: unknown,
): TelegramAdSalePaymentNoteBaseline {
  const row = object(value, [
    'accountId',
    'transactionId',
    'amount',
    'currency',
    'amountInPrimaryCurrency',
    'exchangeRateToPrimary',
    'paidAt',
    'notes',
    'allocations',
  ]);
  if (!Array.isArray(row.allocations) || row.allocations.length > 100)
    throw invalid();
  const ids = new Set<string>();
  const allocations = row.allocations
    .map((value) => {
      const item = object(value, [
        'placementId',
        'amount',
        'currency',
        'amountInPrimaryCurrency',
      ]);
      const placementId = string(item.placementId);
      if (ids.has(placementId)) throw invalid();
      ids.add(placementId);
      return {
        placementId,
        amount: money(item.amount),
        currency: currency(item.currency),
        amountInPrimaryCurrency: money(item.amountInPrimaryCurrency),
      };
    })
    .sort((a, b) => a.placementId.localeCompare(b.placementId));
  return {
    accountId: string(row.accountId),
    transactionId: nullableString(row.transactionId),
    amount: money(row.amount),
    currency: currency(row.currency),
    amountInPrimaryCurrency: money(row.amountInPrimaryCurrency),
    exchangeRateToPrimary: money(row.exchangeRateToPrimary),
    paidAt: date(row.paidAt),
    notes: note(row.notes),
    allocations,
  };
}
export function normalizeLocalEdit(saleId: string, input: unknown) {
  const row = object(
    input,
    ['clientCommandId', 'expectedSaleUpdatedAt', 'paymentNotes'],
    ['metadata'],
  );
  const clientCommandId = string(row.clientCommandId).toLowerCase();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      clientCommandId,
    )
  )
    throw invalid();
  const expectedSaleUpdatedAt = date(row.expectedSaleUpdatedAt);
  let metadata: TelegramAdSaleLocalEditReceiptRequest['metadata'];
  if ('metadata' in row) {
    const value = object(row.metadata, ['expected', 'changes']);
    const expected = description(
      value.expected,
      false,
    ) as TelegramAdSaleDescription;
    const changes = adSaleDescriptionPatch(description(value.changes, true));
    if (
      !Object.keys(changes).length ||
      !Object.entries(changes).some(
        ([key, val]) =>
          expected[key as keyof TelegramAdSaleDescription] !== val,
      )
    )
      throw invalid();
    metadata = { expected, changes };
  }
  if (
    !Array.isArray(row.paymentNotes) ||
    row.paymentNotes.length > TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT ||
    (!metadata && row.paymentNotes.length === 0)
  )
    throw invalid();
  const ids = new Set<string>();
  const paymentNotes = row.paymentNotes
    .map((value) => {
      const item = object(value, [
        'paymentId',
        'expectedUpdatedAt',
        'expected',
        'notes',
      ]);
      const paymentId = string(item.paymentId);
      const expected = normalizePaymentNoteBaseline(item.expected);
      const notes = note(item.notes);
      if (ids.has(paymentId) || notes === expected.notes) throw invalid();
      ids.add(paymentId);
      return {
        paymentId,
        expectedUpdatedAt: date(item.expectedUpdatedAt),
        expected,
        notes,
      };
    })
    .sort((a, b) => a.paymentId.localeCompare(b.paymentId));
  const command = {
    clientCommandId,
    expectedSaleUpdatedAt,
    metadata,
    paymentNotes,
  };
  return {
    ...command,
    requestHash: managedPostSendPayloadHash({ version: 1, saleId, ...command }),
  };
}
