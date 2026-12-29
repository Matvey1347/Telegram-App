import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConsumerFinanceRefundableExpenseInput } from '@telegram-system/shared';
import { PrismaService } from '@api/prisma/prisma.service';
import { acquirePostgresTransactionLock } from '@api/prisma/postgres-advisory-lock';
import { financeAccountAllocationLockKey } from '@consumer-finance/api/assets/finance-asset-locks';
import {
  TELEGRAM_BOT_DELIVERY_WRITER,
  type TelegramBotDeliveryWriterPort,
} from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import { FinanceLedgerService } from '@consumer-finance/api/ledger/finance-ledger.service';
import {
  FINANCE_OBLIGATION_PRESENTATION,
  type FinanceObligationPresentationPort,
} from '@consumer-finance/api/obligations/finance-obligation-presentation.port';
import type {
  FinanceDebtInputDto,
  FinanceDebtOffsetDto,
  FinanceDebtQueryDto,
  FinanceDebtSettlementDto,
} from '@consumer-finance/api/obligations/finance-obligation.dto';
import {
  financeObligationDeliveryTarget,
  financeObligationProfile,
} from '@consumer-finance/api/obligations/finance-obligation-context';
import { financeObligationDate } from '@consumer-finance/api/obligations/finance-obligation-date';
import { offsetFinanceDebts } from './finance-debt-offset';
import { settleFinanceDebt } from './finance-debt-settlement';
import { growFinanceReceivable } from './finance-debt-growth';
import { financeSharedExpenseOwnShare } from './finance-shared-expense-split';
import {
  financeDebtSelect,
  financeDebtView,
} from '@consumer-finance/api/obligations/finance-obligation-view';
import { financePositiveAmount } from '@consumer-finance/api/ledger/finance-positive-amount';
import { lockFinancePreferencesAgainstImport, lockFinanceWriterAgainstImport } from '@consumer-finance/api/portability/finance-portability-settlements';
import {
  removeFinanceGrowthExpense,
  removeFinanceDebtAndAllocations,
  reverseFinanceExpenseGrowths,
} from './finance-debt-growth-removal';

const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });

@Injectable()
export class FinanceDebtService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: FinanceLedgerService,
    @Inject(TELEGRAM_BOT_DELIVERY_WRITER)
    private readonly delivery: TelegramBotDeliveryWriterPort,
    @Inject(FINANCE_OBLIGATION_PRESENTATION)
    private readonly presentation: FinanceObligationPresentationPort,
  ) {}

  async list(profileId: string, query: FinanceDebtQueryDto) {
    const limit = query.limit ?? 30;
    const [profile, rows] = await Promise.all([
      this.prisma.financeProfile.findUnique({
        where: { id: profileId },
        select: { timezone: true },
      }),
      this.prisma.financeDebt.findMany({
        where: {
          profileId,
          ...(query.id ? { id: query.id } : {}),
          ...(query.status ? { status: query.status } : {}),
        },
        select: financeDebtSelect,
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        cursor: query.cursor ? { id: query.cursor } : undefined,
        skip: query.cursor ? 1 : 0,
        take: limit + 1,
      }),
    ]);
    if (!profile) throw new NotFoundException('Finance profile not found');
    const hasMore = rows.length > limit;
    const items = rows
      .slice(0, limit)
      .map((row) => financeDebtView(row, profile.timezone));
    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  }

  async create(profileId: string, input: FinanceDebtInputDto) {
    const amount = this.amount(input.amount);
    const name = this.name(input.name);
    const occurredAt = new Date().toISOString();
    const selectedAccount = await this.prisma.financeAccount.findFirst({
      where: { id: input.accountId, profileId, archivedAt: null },
      select: { id: true, currency: true },
    });
    if (!selectedAccount) throw new NotFoundException('Finance account not found');
    const recordTransaction = input.recordTransaction !== false;
    const profile = recordTransaction
      ? await this.ledger.profileContext(profileId)
      : null;
    const rates = profile
      ? await this.ledger.prepareTransactionRateSource(profile, [
          { currency: selectedAccount.currency, occurredAt },
        ])
      : null;
    const result = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const [obligationProfile, account] = await Promise.all([
        financeObligationProfile(tx, profileId),
        tx.financeAccount.findFirst({
          where: { id: input.accountId, profileId, archivedAt: null },
          select: { id: true, currency: true },
        }),
      ]);
      if (!account) throw new NotFoundException('Finance account not found');
      const dueAt = financeObligationDate(input.dueDate, obligationProfile.timezone);
      const debt = await tx.financeDebt.create({
        data: {
          profileId,
          accountId: account.id,
          direction: input.direction,
          name,
          emoji: input.emoji?.trim() || null,
          amount,
          currency: account.currency,
          dueAt,
          scheduleTimezone: obligationProfile.timezone,
          note: this.note(input.note),
        },
        select: financeDebtSelect,
      });
      if (!recordTransaction) {
        const scheduledAt = await this.schedule(tx, obligationProfile, debt);
        return {
          value: financeDebtView(debt, obligationProfile.timezone),
          scheduledAt,
        };
      }
      if (!profile || !rates) throw new Error('Debt transaction context is missing');
      // When cash moved, record it without affecting income/expense analytics.
      const transactionInput = {
        accountId: account.id,
        type:
          input.direction === 'I_OWE'
            ? ('INCOME' as const)
            : ('EXPENSE' as const),
        amount: amount.toString(),
        economicAmount: '0',
        description: name,
        occurredAt,
      };
      const writeContext = await this.ledger.prepareTransactionWriteContext(
        tx,
        profileId,
        [transactionInput],
        rates,
      );
      const transaction = await this.ledger.createTransactionInTransaction(
        tx,
        profile,
        transactionInput,
        'MINI_APP',
        undefined,
        writeContext,
        {
          suppressMerchantMapping: true,
          purpose:
            input.direction === 'I_OWE' ? 'PASS_THROUGH' : 'DEBT_REPAYMENT',
        },
      );
      const linkedDebt = await tx.financeDebt.update({
        where: { id: debt.id },
        data: { originTransactionId: transaction.id },
        select: financeDebtSelect,
      });
      const scheduledAt = await this.schedule(tx, obligationProfile, linkedDebt);
      return {
        value: financeDebtView(linkedDebt, obligationProfile.timezone),
        scheduledAt,
      };
    });
    if (result.scheduledAt) this.delivery.notify(result.scheduledAt);
    return result.value;
  }

  async createSharedExpense(
    profileId: string,
    input: ConsumerFinanceRefundableExpenseInput,
    transactionId?: string,
  ) {
    // Derived exactly on the server; a client-side float never decides
    // whether the payment adds up.
    const ownShare = financeSharedExpenseOwnShare(input);
    const refundAccountIds = [...new Set(input.participants.flatMap(({ refund }) =>
      refund && refund.accountId !== input.accountId ? [refund.accountId] : [],
    ))];
    const [profile, account, refundAccounts] = await Promise.all([
      this.ledger.profileContext(profileId),
      this.prisma.financeAccount.findFirst({
        where: { id: input.accountId, profileId, archivedAt: null },
        select: { id: true, currency: true },
      }),
      refundAccountIds.length ? this.prisma.financeAccount.findMany({
        where: { id: { in: refundAccountIds }, profileId, archivedAt: null },
        select: { id: true, currency: true },
      }) : [],
    ]);
    if (!account || refundAccounts.length !== refundAccountIds.length)
      throw new NotFoundException('Finance account not found');
    const currencies = new Map([account, ...refundAccounts].map((row) => [row.id, row.currency]));
    const rates = await this.ledger.prepareTransactionRateSource(profile, [
      { currency: account.currency, occurredAt: input.occurredAt },
      ...refundAccounts.map(({ currency }) => ({
        currency, occurredAt: input.occurredAt, targetCurrency: account.currency,
      })),
    ]);
    const participants = input.participants.map((participant) => {
      const { refund } = participant;
      const share = new ExactDecimal(participant.amount);
      const debt = { ...participant, name: this.name(participant.name) };
      if (!refund) return { ...debt, amountValue: share, receipt: null };
      const currency = currencies.get(refund.accountId);
      if (!currency) throw new NotFoundException('Finance account not found');
      const amount = financePositiveAmount(refund.amount, 'Refund amount must be positive');
      if (amount.decimalPlaces() > 30 || amount.gte('1e35'))
        throw new BadRequestException('Refund amount is outside the supported precision');
      const rate = rates.resolve(currency, account.currency, new Date(input.occurredAt)).rate;
      const received = currency === account.currency
        ? new ExactDecimal(amount.toFixed())
        : new ExactDecimal(amount.toFixed()).mul(rate).toDecimalPlaces(2);
      if (received.lte(0) || received.gt(share))
        throw new BadRequestException('Refund exceeds the participant share or is too small to record');
      return {
        ...debt,
        amountValue: share.minus(received),
        receipt: {
          input: {
            accountId: refund.accountId, type: 'INCOME' as const, purpose: 'REIMBURSEMENT' as const,
            amount: amount.toFixed(), occurredAt: input.occurredAt, description: input.description,
          },
          received, currency,
        },
      };
    });
    const debtIds = participants.flatMap(({ debtId, amountValue }) => (debtId && amountValue.gt(0) ? [debtId] : []));
    if (new Set(debtIds).size !== debtIds.length)
      throw new BadRequestException('A debt can only receive one share per expense');
    if (participants.some(({ amountValue, debtId, dueDate }) => amountValue.gt(0) && !debtId && !dueDate))
      throw new BadRequestException('A due date is required for the unpaid share');
    const receipts = participants.flatMap(({ receipt }) => receipt ? [receipt.input] : []);

    const result = await this.prisma.$transaction(async (tx) => {
      if (transactionId || debtIds.length || receipts.length) await lockFinanceWriterAgainstImport(tx, profileId);
      else await lockFinancePreferencesAgainstImport(tx, profileId);
      const previous = transactionId ? await tx.financeTransaction.findFirst({
        where: {
          id: transactionId, profileId, deletedAt: null, type: 'EXPENSE', purpose: 'ORDINARY',
          items: { none: {} }, debtSettlement: { is: null }, debtSettlementReceipt: { is: null },
          recurringPaymentOccurrence: { is: null }, investmentCashFlow: { is: null },
        },
        select: {
          id: true, updatedAt: true, source: true, merchantDisplay: true, accountId: true,
          refunds: { select: { accountId: true } },
          originatedDebts: {
            select: { ...financeDebtSelect, growths: { select: { id: true }, take: 1 } },
            orderBy: { id: 'asc' },
          },
        },
      }) : null;
      if (transactionId && !previous) throw new NotFoundException('Shared expense not found');
      if (previous?.originatedDebts.some(debt =>
        debt.status !== 'OPEN' || debt.growths.length || debt.settlementReceipts.length
      )) throw new ConflictException('Shared expense has debts with later activity');
      const remainingDebts = new Map(previous?.originatedDebts.map(debt => [debt.id, debt]));
      if (receipts.length || previous?.refunds.length) {
        const accountIds = new Set([
          ...currencies.keys(),
          ...(previous ? [previous.accountId, ...previous.refunds.map(refund => refund.accountId)] : []),
        ]);
        for (const id of [...accountIds].sort())
          await acquirePostgresTransactionLock(tx, financeAccountAllocationLockKey(profileId, id));
      }
      if (previous) {
        await reverseFinanceExpenseGrowths(tx, profileId, previous.id, async id => {
          if (!debtIds.includes(id)) await this.refreshDebtReminder(tx, profileId, id, true);
        });
        await tx.financeTransaction.deleteMany({ where: { profileId, refundOfId: previous.id } });
      }
      const obligationProfile = await financeObligationProfile(tx, profileId);
      const transactionInput = {
        accountId: input.accountId,
        categoryId: input.categoryId,
        type: 'EXPENSE' as const,
        amount: new Prisma.Decimal(input.amount).toFixed(),
        economicAmount: ownShare,
        necessity: input.necessity,
        description: input.description,
        merchantDisplay: previous?.merchantDisplay ?? undefined,
        occurredAt: input.occurredAt,
      };
      const writeContext = await this.ledger.prepareTransactionWriteContext(
        tx,
        profileId,
        [transactionInput, ...receipts],
        rates,
      );
      if (receipts.length) {
        for (const [id, currency] of currencies) {
          const current = writeContext.accounts.get(id);
          if (!current) throw new NotFoundException('Finance account not found');
          if (current.currency !== currency) throw new ConflictException('Finance account currency changed');
        }
      }
      const transaction = await this.ledger.createTransactionInTransaction(
        tx,
        profile,
        transactionInput,
        previous?.source ?? 'MINI_APP',
        undefined,
        writeContext,
        previous ? { replaceExpense: { id: previous.id, updatedAt: previous.updatedAt } } : undefined,
      );
      const debts: Array<ReturnType<typeof financeDebtView>> = [];
      const debtGrowths: NonNullable<typeof transaction.debtGrowths> = [];
      const refunds: NonNullable<typeof transaction.refunds> = [];
      const sharedParticipants: NonNullable<typeof transaction.sharedParticipants> = [];
      const scheduledAt: Date[] = [];
      for (const participant of participants) {
        const { receipt, name } = participant;
        let changed = true;
        const participantDebt = participant.originatedDebtId
          ? remainingDebts.get(participant.originatedDebtId)
          : participant.debtId ? undefined : [...remainingDebts.values()].find(debt => debt.name === name);
        if (participant.originatedDebtId && !participantDebt)
          throw new BadRequestException('Unknown participant debt for this shared expense');
        let debt: Prisma.FinanceDebtGetPayload<{ select: typeof financeDebtSelect }> | null = null;
        if (participant.amountValue.gt(0) && participant.debtId) {
          debt = await growFinanceReceivable(tx, {
            profileId,
            debtId: participant.debtId,
            transactionId: transaction.id,
            currency: transaction.currency,
            amount: participant.amountValue,
          });
        } else if (participant.amountValue.gt(0)) {
          const values = {
            accountId: account.id, name, amount: participant.amountValue, currency: transaction.currency,
            dueAt: financeObligationDate(participant.dueDate!, obligationProfile.timezone),
            scheduleTimezone: obligationProfile.timezone, note: input.description?.trim() || null,
          };
          if (participantDebt) {
            remainingDebts.delete(participantDebt.id);
            changed = !this.same(participantDebt, { ...values, direction: 'OWED_TO_ME', emoji: participantDebt.emoji });
            if (changed) {
              const { count } = await tx.financeDebt.updateMany({
                where: { id: participantDebt.id, profileId, version: participantDebt.version },
                data: { ...values, version: { increment: 1 } },
              });
              if (count !== 1) throw new ConflictException('Finance debt changed concurrently');
            }
            debt = changed ? await tx.financeDebt.findUniqueOrThrow({
              where: { id: participantDebt.id }, select: financeDebtSelect,
            }) : participantDebt;
          } else {
            debt = await tx.financeDebt.create({
              data: { ...values, profileId, direction: 'OWED_TO_ME', originTransactionId: transaction.id },
              select: financeDebtSelect,
            });
          }
        }
        if (receipt) {
          const credit = await this.ledger.createTransactionInTransaction(
            tx, profile, receipt.input, 'MINI_APP', undefined, writeContext,
            {
              suppressMerchantMapping: true,
              refund: {
                refundOfId: transaction.id, refundParticipant: name, refundDebtId: debt?.id,
                refundShare: new ExactDecimal(participant.amount),
                refundAmountInExpenseCurrency: receipt.received,
              },
            },
          );
          refunds.push({ id: credit.id, name, accountId: receipt.input.accountId,
            accountName: credit.account?.name ?? '', currency: receipt.currency,
            amount: receipt.input.amount, amountInExpenseCurrency: receipt.received.toFixed() });
        }
        sharedParticipants.push({
          name, amount: new ExactDecimal(participant.amount).toFixed(),
          dueDate: participant.dueDate,
          ...(participant.debtId ? { debtId: participant.debtId } : debt ? { originatedDebtId: debt.id } : {}),
          refund: participant.refund,
        });
        if (!debt) continue;
        if (changed && (participant.debtId || participantDebt)) {
          await this.delivery.cancelPendingInTransaction(tx, { financeDebtId: debt.id });
        }
        if (participant.debtId) {
          debtGrowths.push({
            debtId: debt.id,
            name: debt.name,
            amount: participant.amountValue.toString(),
          });
        }
        const schedule = changed ? await this.schedule(tx, obligationProfile, debt, Boolean(previous)) : null;
        if (schedule) scheduledAt.push(schedule);
        debts.push(financeDebtView(debt, obligationProfile.timezone));
      }
      if (remainingDebts.size) {
        const removed = await tx.financeDebt.deleteMany({
          where: {
            profileId, originTransactionId: transactionId,
            OR: [...remainingDebts.values()].map(({ id, version }) => ({ id, version })),
          },
        });
        if (removed.count !== remainingDebts.size)
          throw new ConflictException('Finance debt changed concurrently');
      }
      const originatedDebtId = debts.find(
        (debt) => debt.originTransactionId === transaction.id,
      )?.id;
      return {
        transaction: {
          ...transaction,
          ...(debtGrowths.length ? { debtGrowths } : {}),
          ...(refunds.length ? { refunds } : {}),
          originatedDebtId,
          sharedParticipants,
        },
        debts,
        scheduledAt,
      };
    });
    const nextSchedule = result.scheduledAt.sort(
      (left, right) => left.getTime() - right.getTime(),
    )[0];
    if (transactionId) await this.delivery.reschedule();
    else if (nextSchedule) this.delivery.notify(nextSchedule);
    return { transaction: result.transaction, debts: result.debts };
  }

  async update(profileId: string, id: string, input: FinanceDebtInputDto) {
    const amount = this.amount(input.amount);
    const result = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const existing = await tx.financeDebt.findFirst({
        where: { id, profileId },
        select: { ...financeDebtSelect, growths: { select: { id: true }, take: 1 } },
      });
      if (!existing) throw new NotFoundException('Finance debt not found');
      if (existing.status !== 'OPEN')
        throw new ConflictException('Settled debt cannot be changed');
      if (existing.settlementReceipts?.length)
        throw new ConflictException(
          'Debt with settlement history cannot be edited',
        );
      const [profile, account] = await Promise.all([
        financeObligationProfile(tx, profileId),
        tx.financeAccount.findFirst({
          where: {
            id: input.accountId,
            profileId,
            ...(input.accountId === existing.accountId
              ? {}
              : { archivedAt: null }),
          },
          select: { id: true, currency: true },
        }),
      ]);
      if (!account) throw new NotFoundException('Finance account not found');
      const dueAt = financeObligationDate(input.dueDate, profile.timezone);
      const values = {
        direction: input.direction,
        name: this.name(input.name),
        emoji: input.emoji?.trim() || null,
        amount,
        accountId: account.id,
        currency: account.currency,
        dueAt,
        scheduleTimezone: profile.timezone,
        note: this.note(input.note),
      };
      if (existing.growths?.length && (
        !existing.amount.equals(values.amount) || existing.direction !== values.direction ||
        existing.accountId !== values.accountId || existing.currency !== values.currency
      )) throw new ConflictException('Debt with linked growth cannot change amount, direction, account or currency');
      if (this.same(existing, values)) {
        return {
          value: financeDebtView(existing, profile.timezone),
          scheduledAt: null,
          reschedule: false,
        };
      }
      const claimed = await tx.financeDebt.updateMany({
        where: { id, profileId, status: 'OPEN', version: existing.version },
        data: { ...values, version: { increment: 1 } },
      });
      if (claimed.count !== 1)
        throw new ConflictException('Finance debt changed concurrently');
      if (existing.originTransactionId) {
        await this.ledger.syncDebtOriginInTransaction(
          tx,
          {
            id: profileId,
            defaultCurrency: profile.defaultCurrency,
            timezone: profile.timezone,
            workspaceId: profile.botIntegration.workspaceId,
          },
          {
            transactionId: existing.originTransactionId,
            previousAmount: existing.amount,
            previousAccountId: existing.accountId,
            previousDirection: existing.direction,
            amount,
            accountId: account.id,
            direction: input.direction,
            name: values.name,
          },
        );
      }
      const debt = await tx.financeDebt.findUniqueOrThrow({
        where: { id },
        select: financeDebtSelect,
      });
      await this.delivery.cancelPendingInTransaction(tx, {
        financeDebtId: debt.id,
      });
      const scheduledAt = await this.schedule(tx, profile, debt);
      return {
        value: financeDebtView(debt, profile.timezone),
        scheduledAt,
        reschedule: true,
      };
    });
    if (result.reschedule) {
      if (result.scheduledAt) this.delivery.notify(result.scheduledAt);
      await this.delivery.reschedule();
    }
    return result.value;
  }

  async remove(profileId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceWriterAgainstImport(tx, profileId);
      await removeFinanceDebtAndAllocations(tx, profileId, id, (debtId) =>
        this.refreshDebtReminder(tx, profileId, debtId),
      );
    });
    await this.delivery.reschedule();
    return { deleted: true as const };
  }

  async removeSharedExpense(
    profileId: string,
    debtId: string,
    transactionId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceWriterAgainstImport(tx, profileId);
      await removeFinanceGrowthExpense(
        tx, profileId, transactionId,
        (id) => this.refreshDebtReminder(tx, profileId, id),
        debtId,
      );
    });
    await this.delivery.reschedule();
    return { deleted: true as const };
  }

  async removeSharedExpenseTransaction(profileId: string, transactionId: string) {
    const changed = await this.prisma.$transaction(async (tx) => {
      await lockFinanceWriterAgainstImport(tx, profileId);
      return this.removeSharedExpenseInTransaction(tx, profileId, transactionId);
    });
    if (changed) await this.delivery.reschedule();
    return { deleted: true as const };
  }

  private async removeSharedExpenseInTransaction(
    tx: Prisma.TransactionClient, profileId: string, transactionId: string,
  ) {
    const expense = await tx.financeTransaction.findFirst({
      where: {
        id: transactionId, profileId, deletedAt: null, type: 'EXPENSE', purpose: 'ORDINARY',
        OR: [{ refunds: { some: {} } }, { originatedDebts: { some: {} } }, { debtGrowths: { some: {} } }],
      },
      select: { _count: { select: { originatedDebts: true } } },
    });
    if (!expense) return false;
    if (expense._count.originatedDebts) {
      const { count } = await tx.financeDebt.deleteMany({
        where: {
          profileId, originTransactionId: transactionId, status: 'OPEN',
          growths: { none: {} }, settlementReceipts: { none: {} },
        },
      });
      if (count !== expense._count.originatedDebts)
        throw new ConflictException('Shared expense has debts with later activity');
    }
    await removeFinanceGrowthExpense(tx, profileId, transactionId, (id) =>
      this.refreshDebtReminder(tx, profileId, id),
    );
    return true;
  }

  private async refreshDebtReminder(
    tx: Prisma.TransactionClient,
    profileId: string,
    debtId: string,
    futureOnly = false,
  ) {
    const canceled = await this.delivery.cancelPendingInTransaction(tx, { financeDebtId: debtId });
    if (canceled) {
      const remaining = await tx.financeDebt.findUniqueOrThrow({
        where: { id: debtId },
        select: financeDebtSelect,
      });
      await this.schedule(tx, await financeObligationProfile(tx, profileId), remaining, futureOnly);
    }
  }

  settle(profileId: string, id: string, input: FinanceDebtSettlementDto) {
    return settleFinanceDebt(
      this.prisma,
      this.ledger,
      this.delivery,
      profileId,
      id,
      input,
      async (tx, debt) =>
        this.schedule(tx, await financeObligationProfile(tx, profileId), debt),
    );
  }

  offset(profileId: string, id: string, input: FinanceDebtOffsetDto) {
    return offsetFinanceDebts(
      this.prisma,
      this.delivery,
      profileId,
      id,
      input,
      (tx, debtId) => this.refreshDebtReminder(tx, profileId, debtId),
    );
  }

  private async schedule(
    tx: Prisma.TransactionClient,
    profile: Awaited<ReturnType<typeof financeObligationProfile>>,
    debt: Prisma.FinanceDebtGetPayload<{ select: typeof financeDebtSelect }>,
    futureOnly = false,
  ) {
    if (futureOnly && debt.dueAt.getTime() <= Date.now()) return null;
    const target = financeObligationDeliveryTarget(profile);
    if (!target) return null;
    const message = this.presentation.debtDue({
      botIntegrationId: profile.botIntegrationId,
      debtId: debt.id,
      debtName: debt.name,
      amount: debt.amount.toString(),
      currency: debt.currency,
      locale: target.locale,
    });
    const delivery = await this.delivery.enqueueInTransaction(tx, {
      ...target,
      financeDebtId: debt.id,
      message,
      scheduledAt: debt.dueAt,
      idempotencyKey: `finance-debt:${debt.id}:${debt.version}:${debt.dueAt.toISOString()}`,
    });
    return delivery.scheduledAt;
  }

  private amount(value: string) {
    return financePositiveAmount(value, 'Debt amount must be positive');
  }

  private name(value: string) {
    const name = value.trim();
    if (!name) throw new BadRequestException('Debt name is required');
    return name;
  }

  private note(value?: string | null) {
    return value?.trim() || null;
  }

  private same(
    existing: Prisma.FinanceDebtGetPayload<{
      select: typeof financeDebtSelect;
    }>,
    values: {
      direction: FinanceDebtInputDto['direction'];
      name: string;
      emoji: string | null;
      amount: Prisma.Decimal;
      accountId: string;
      currency: string;
      dueAt: Date;
      scheduleTimezone: string;
      note: string | null;
    },
  ) {
    return (
      existing.direction === values.direction &&
      existing.name === values.name &&
      existing.emoji === values.emoji &&
      existing.amount.equals(values.amount) &&
      existing.accountId === values.accountId &&
      existing.currency === values.currency &&
      existing.dueAt.getTime() === values.dueAt.getTime() &&
      existing.scheduleTimezone === values.scheduleTimezone &&
      existing.note === values.note
    );
  }
}
