import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceImportDocument,
  ConsumerFinanceImportDocumentV2,
  ConsumerFinanceImportProgress,
  ConsumerFinanceImportResult,
} from '@telegram-system/shared';
import type {
  TelegramBotDeliveryWriterPort,
  TransactionalTelegramDeliveryInput,
} from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import { t } from '@consumer-finance/api/i18n/finance-chat-i18n';
import {
  financeObligationDeliveryTarget,
  financeObligationProfile,
} from '@consumer-finance/api/obligations/finance-obligation-context';
import type { FinanceObligationPresentationPort } from '@consumer-finance/api/obligations/finance-obligation-presentation.port';
import {
  financeLocalCalendarDate,
  financeRecurrenceAnchor,
} from '@consumer-finance/api/obligations/finance-obligation-date';

type Progress = (
  item: ConsumerFinanceImportProgress,
  current: number,
  total: number,
) => void;

const BATCH_SIZE = 250;
const decimal = (value: string) => new Prisma.Decimal(value);
const optionalDate = (value: string | null | undefined) =>
  value ? new Date(value) : null;
const batches = <T>(rows: T[]) =>
  Array.from({ length: Math.ceil(rows.length / BATCH_SIZE) }, (_, index) =>
    rows.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
  );

function stopIfAborted(signal: AbortSignal) {
  if (!signal.aborted) return;
  const error = new Error('Import cancelled');
  error.name = 'AbortError';
  throw error;
}

function report(
  onProgress: Progress,
  section: ConsumerFinanceImportProgress['section'],
  processed: number,
  total: number,
  stepStart: number,
) {
  const fraction = total ? processed / total : 1;
  onProgress(
    { phase: 'IMPORTING', section, processed, total },
    stepStart + fraction,
    15,
  );
}

async function enqueueDeliveries(
  tx: Prisma.TransactionClient,
  delivery: TelegramBotDeliveryWriterPort,
  rows: TransactionalTelegramDeliveryInput[],
  signal: AbortSignal,
) {
  const scheduledAt: Date[] = [];
  for (const batch of batches(rows)) {
    stopIfAborted(signal);
    const queued = await delivery.enqueueManyInTransaction(tx, batch);
    scheduledAt.push(...queued.map((row) => row.scheduledAt));
  }
  return scheduledAt;
}

export async function writeFinanceObligationImport(input: {
  tx: Prisma.TransactionClient;
  profileId: string;
  document: ConsumerFinanceImportDocument;
  accountIds: ReadonlyMap<string, string>;
  categoryIds: ReadonlyMap<string, string>;
  transactionIds: ReadonlyMap<string, string>;
  debtIds?: ReadonlyMap<string, string>;
  delivery: TelegramBotDeliveryWriterPort;
  presentation: FinanceObligationPresentationPort;
  onProgress: Progress;
  signal: AbortSignal;
}) {
  const {
    tx,
    profileId,
    document,
    delivery,
    presentation,
    onProgress,
    signal,
  } = input;
  const reminders = document.data.reminders ?? [];
  const debts: NonNullable<ConsumerFinanceImportDocumentV2['data']['debts']> =
    document.data.debts ?? [];
  const regularPayments = document.data.regularPayments ?? [];
  const accounts = document.data.accounts ?? [];
  const categories = document.data.categories ?? [];
  const accountByRef = new Map(accounts.map((row) => [row.ref, row]));
  const categoryByRef = new Map(categories.map((row) => [row.ref, row]));
  stopIfAborted(signal);
  const profile = await financeObligationProfile(tx, profileId);
  const target = financeObligationDeliveryTarget(profile);
  const scheduledAt: Date[] = [];

  const preparedReminders = reminders.map((row) => ({
    id: randomUUID(),
    row,
    nextOccurrenceAt: new Date(row.nextOccurrenceAt),
    reminderOffsetMinutes: row.reminderOffsetMinutes ?? 0,
  }));
  let processed = 0;
  for (const batch of batches(preparedReminders)) {
    stopIfAborted(signal);
    await tx.financeReminder.createMany({
      data: batch.map(
        ({ id, row, nextOccurrenceAt, reminderOffsetMinutes }) => ({
          id,
          profileId,
          name: row.name.trim(),
          amount: decimal(row.amount),
          currency: row.currency,
          recurrence: 'MONTHLY' as const,
          dayOfMonth: row.dayOfMonth,
          reminderOffsetMinutes,
          nextOccurrenceAt,
          enabled: row.enabled ?? true,
        }),
      ),
    });
    processed += batch.length;
    report(onProgress, 'reminders', processed, reminders.length, 6);
  }
  if (!preparedReminders.length) report(onProgress, 'reminders', 0, 0, 6);
  if (target) {
    const deliveries = preparedReminders.flatMap(
      ({ id, row, nextOccurrenceAt, reminderOffsetMinutes }) => {
        if (!(row.enabled ?? true)) return [];
        const dueAt = new Date(
          nextOccurrenceAt.getTime() - reminderOffsetMinutes * 60_000,
        );
        return [
          {
            ...target,
            financeReminderId: id,
            message: {
              text: t(target.locale, 'reminderNotification', {
                name: row.name.trim(),
                amount: row.amount,
                currency: row.currency,
              }),
            },
            scheduledAt: dueAt,
            idempotencyKey: `finance-reminder:${id}:${nextOccurrenceAt.toISOString()}`,
          },
        ];
      },
    );
    scheduledAt.push(
      ...(await enqueueDeliveries(tx, delivery, deliveries, signal)),
    );
  }

  const preparedDebts = debts.map((row) => ({
    id: input.debtIds?.get(row.ref) ?? randomUUID(),
    row,
    version: row.version ?? 1,
    account: accountByRef.get(row.accountRef)!,
    dueAt: new Date(row.dueAt),
  }));
  processed = 0;
  for (const batch of batches(preparedDebts)) {
    stopIfAborted(signal);
    await tx.financeDebt.createMany({
      data: batch.map(({ id, row, account, dueAt, version }) => ({
        id,
        profileId,
        accountId: input.accountIds.get(row.accountRef)!,
        settlementTransactionId: row.settlementTransactionRef
          ? input.transactionIds.get(row.settlementTransactionRef)!
          : null,
        direction: row.direction,
        status: row.status ?? 'OPEN',
        name: row.name.trim(),
        emoji: row.emoji?.trim() || null,
        version,
        originTransactionId: row.originTransactionRef
          ? input.transactionIds.get(row.originTransactionRef)!
          : null,
        amount: decimal(row.amount),
        currency: account.currency,
        dueAt,
        scheduleTimezone: row.scheduleTimezone,
        note: row.note?.trim() || null,
        settledAt: optionalDate(row.settledAt),
      })),
    });
    processed += batch.length;
    report(onProgress, 'debts', processed, debts.length, 7);
  }
  if (!preparedDebts.length) report(onProgress, 'debts', 0, 0, 7);
  if (target) {
    const deliveries = preparedDebts.flatMap(
      ({ id, row, account, dueAt, version }) =>
        (row.status ?? 'OPEN') === 'OPEN'
          ? [
              {
                ...target,
                financeDebtId: id,
                message: presentation.debtDue({
                  botIntegrationId: profile.botIntegrationId,
                  debtId: id,
                  debtName: row.name.trim(),
                  amount: row.amount,
                  currency: account.currency,
                  locale: target.locale,
                }),
                scheduledAt: dueAt,
                idempotencyKey: `finance-debt:${id}:${document.version === 2 ? version : 0}:${dueAt.toISOString()}`,
              },
            ]
          : [],
    );
    scheduledAt.push(
      ...(await enqueueDeliveries(tx, delivery, deliveries, signal)),
    );
  }

  const preparedPayments = regularPayments.map((row) => {
    const id = randomUUID();
    const nextOccurrenceAt = new Date(row.nextOccurrenceAt);
    const localDate = financeLocalCalendarDate(nextOccurrenceAt, row.scheduleTimezone);
    const anchor = financeRecurrenceAnchor(localDate, row.recurrence);
    const [year, month, day] = localDate.split('-').map(Number);
    const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const compatible = row.anchorDay != null &&
      Math.min(row.anchorDay, monthLength) === day &&
      (row.recurrence === 'MONTHLY' ||
        (row.recurrence === 'YEARLY' && row.anchorMonth === month));
    return {
      id,
      row,
      account: accountByRef.get(row.accountRef)!,
      category: row.categoryRef ? categoryByRef.get(row.categoryRef)! : null,
      nextOccurrenceAt,
      anchor: compatible
        ? { anchorDay: row.anchorDay!, anchorMonth: row.recurrence === 'YEARLY' ? row.anchorMonth! : null }
        : anchor,
      status: row.status ?? ('ACTIVE' as const),
    };
  });
  const paymentIdByRef = new Map(
    preparedPayments.map(({ id, row }) => [row.ref, id]),
  );
  processed = 0;
  for (const batch of batches(preparedPayments)) {
    stopIfAborted(signal);
    await tx.financeRecurringPayment.createMany({
      data: batch.map(
        ({ id, row, account, category, nextOccurrenceAt, anchor, status }) => ({
          id,
          profileId,
          accountId: input.accountIds.get(row.accountRef)!,
          categoryId: row.categoryRef
            ? input.categoryIds.get(row.categoryRef)!
            : null,
          name: row.name.trim(),
          emoji: row.emoji?.trim() || null,
          amount: decimal(row.amount),
          currency: account.currency,
          recurrence: row.recurrence,
          intervalCount: row.intervalCount ?? 1,
          ...anchor,
          nextOccurrenceAt,
          scheduleTimezone: row.scheduleTimezone,
          note: row.note?.trim() || null,
          necessity: row.necessity ?? category?.necessity ?? 'UNSPECIFIED',
          status,
          version: row.version ?? 1,
        }),
      ),
    });
    await tx.financeRecurringPaymentRevision.createMany({
      data: batch.flatMap<Prisma.FinanceRecurringPaymentRevisionCreateManyInput>(
        ({ id, row, account, category, nextOccurrenceAt, anchor, status }) => row.revisions ? row.revisions.map((revision) => ({
          ...revision,
          recurringPaymentId: id,
          amount: decimal(revision.amount),
          accountId: input.accountIds.get(revision.accountId) ?? revision.accountId,
          categoryId: revision.categoryId ? input.categoryIds.get(revision.categoryId) ?? revision.categoryId : null,
          nextOccurrenceAt: new Date(revision.nextOccurrenceAt),
          effectiveAt: new Date(revision.effectiveAt),
        })) : [{
          recurringPaymentId: id,
          version: row.version ?? 1,
          kind: 'CREATED' as const,
          name: row.name.trim(),
          amount: decimal(row.amount),
          currency: account.currency,
          accountId: input.accountIds.get(row.accountRef)!,
          accountName: account.name,
          categoryId: row.categoryRef
            ? input.categoryIds.get(row.categoryRef)!
            : null,
          categoryName: category?.name ?? null,
          categoryKey: category?.key ?? null,
          recurrence: row.recurrence,
          intervalCount: row.intervalCount ?? 1,
          ...anchor,
          nextOccurrenceAt,
          scheduleTimezone: row.scheduleTimezone,
          note: row.note?.trim() || null,
          necessity: row.necessity ?? category?.necessity ?? 'UNSPECIFIED',
          status,
        }],
      ),
    });
    processed += batch.length;
    report(onProgress, 'regularPayments', processed, regularPayments.length, 8);
  }
  if (!preparedPayments.length) report(onProgress, 'regularPayments', 0, 0, 8);
  const historicOccurrences = (document.data.transactions ?? [])
    .filter(
      (row): row is typeof row & { recurringPaymentRef: string } =>
        typeof row.recurringPaymentRef === 'string',
    )
    .map((row) => {
      const payment = regularPayments.find(
        (item) => item.ref === row.recurringPaymentRef,
      )!;
      return {
        id: randomUUID(),
        recurringPaymentId: paymentIdByRef.get(row.recurringPaymentRef)!,
        transactionId: input.transactionIds.get(row.ref)!,
        scheduledFor: new Date(row.recurringPaymentOccurrence?.scheduledFor ?? row.occurredAt),
        scheduledAmount: decimal(row.recurringPaymentOccurrence?.scheduledAmount ?? payment.amount),
        paidAmount: decimal(row.recurringPaymentOccurrence?.paidAmount ?? row.amount),
        currency: row.recurringPaymentOccurrence?.currency ?? accountByRef.get(row.accountRef)!.currency,
        advancesSchedule: row.recurringPaymentOccurrence?.advancesSchedule ?? true,
        confirmedAt: new Date(row.recurringPaymentOccurrence?.confirmedAt ?? row.occurredAt),
        futureAmountAppliedAt: optionalDate(row.recurringPaymentOccurrence?.futureAmountAppliedAt),
        configVersion: row.recurringPaymentOccurrence?.configVersion ?? 1,
      };
    });
  for (const batch of batches(historicOccurrences)) {
    stopIfAborted(signal);
    await tx.financeRecurringPaymentOccurrence.createMany({
      data: batch.map((row) => ({
        ...row,
        profileId,
      })),
    });
  }
  if (target) {
    const deliveries = preparedPayments.flatMap(
      ({ id, row, account, nextOccurrenceAt, status }) =>
        status === 'ACTIVE'
          ? [
              {
                ...target,
                financeRecurringPaymentId: id,
                message: presentation.regularPaymentDue({
                  botIntegrationId: profile.botIntegrationId,
                  regularPaymentId: id,
                  name: row.name.trim(),
                  amount: row.amount,
                  currency: account.currency,
                  expectedOccurrenceAt: nextOccurrenceAt,
                  configVersion: row.version ?? 1,
                  locale: target.locale,
                }),
                scheduledAt: nextOccurrenceAt,
                idempotencyKey: `finance-regular:${id}:${row.version ?? 1}:${nextOccurrenceAt.toISOString()}`,
              },
            ]
          : [],
    );
    scheduledAt.push(
      ...(await enqueueDeliveries(tx, delivery, deliveries, signal)),
    );
  }

  const counts: ConsumerFinanceImportResult['counts'] = {
    reminders: reminders.length,
    debts: debts.length,
    regularPayments: regularPayments.length,
  };
  const debtIds = new Map(preparedDebts.map(({ id, row }) => [row.ref, id]));
  return { counts, scheduledAt, debtIds };
}
