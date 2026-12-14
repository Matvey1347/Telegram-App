import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@api/prisma/prisma.service';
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
  FinanceDebtQueryDto,
  FinanceDebtSettlementDto,
  FinanceSharedExpenseInputDto,
} from '@consumer-finance/api/obligations/finance-obligation.dto';
import {
  financeObligationDeliveryTarget,
  financeObligationProfile,
} from '@consumer-finance/api/obligations/finance-obligation-context';
import { financeObligationDate } from '@consumer-finance/api/obligations/finance-obligation-date';
import { settleFinanceDebt } from './finance-debt-settlement';
import { growFinanceReceivable } from './finance-debt-growth';
import { financeSharedExpenseOwnShare } from './finance-shared-expense-split';
import {
  financeDebtSelect,
  financeDebtView,
} from '@consumer-finance/api/obligations/finance-obligation-view';
import { convertFinanceExpense } from '@consumer-finance/api/ledger/finance-convertible-expense';
import { financePositiveAmount } from '@consumer-finance/api/ledger/finance-positive-amount';
import { lockFinanceImport } from '@consumer-finance/api/portability/finance-portability-settlements';
import {
  removeFinanceGrowthExpense,
  removeFinanceDebtAndAllocations,
} from './finance-debt-growth-removal';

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
    input: FinanceSharedExpenseInputDto,
    transactionId?: string,
  ) {
    // Derived exactly on the server; a client-side float never decides
    // whether the payment adds up.
    let ownShare: string;
    try {
      ownShare = financeSharedExpenseOwnShare(input);
    } catch (error) {
      if (!transactionId) throw error;
      return this.prisma.$transaction(async (tx) => {
        await this.ledger.lockTransaction(tx, profileId, transactionId);
        const existing = await tx.financeTransaction.findFirst({
          where: { id: transactionId, profileId, deletedAt: null },
          select: { originatedDebts: { select: { id: true }, take: 1 } },
        });
        if (!existing) throw new NotFoundException('Finance transaction not found');
        if (existing.originatedDebts.length) throw new ConflictException('Expense was already shared with different details');
        throw error;
      });
    }
    const participants = input.participants.map((participant) => ({
      ...participant,
      name: this.name(participant.name),
      amountValue: new Prisma.Decimal(participant.amount),
    }));
    const debtIds = participants.flatMap(({ debtId }) => (debtId ? [debtId] : []));
    if (transactionId && debtIds.length)
      throw new BadRequestException('Converting an existing expense requires new debts');
    if (new Set(debtIds).size !== debtIds.length)
      throw new BadRequestException('A debt can only receive one share per expense');

    const origin = transactionId ? await this.prisma.financeTransaction.findFirst({
      where: { id: transactionId, profileId, deletedAt: null }, select: { accountId: true },
    }) : null;
    if (transactionId && !origin) throw new NotFoundException('Finance transaction not found');
    const [profile, account] = await Promise.all([
      this.ledger.profileContext(profileId),
      this.prisma.financeAccount.findFirst({
        where: { id: origin?.accountId ?? input.accountId, profileId, ...(transactionId ? {} : { archivedAt: null }) },
        select: { id: true, currency: true },
      }),
    ]);
    if (!account) throw new NotFoundException('Finance account not found');
    const rates = transactionId ? undefined : await this.ledger.prepareTransactionRateSource(profile, [
      { currency: account.currency, occurredAt: input.occurredAt },
    ]);
    const result = await this.prisma.$transaction(async (tx) => {
      if (debtIds.length) await lockFinanceImport(tx, profileId);
      if (transactionId) await this.ledger.lockTransaction(tx, profileId, transactionId);
      const obligationProfile = await financeObligationProfile(tx, profileId);
      const converted = transactionId ? await convertFinanceExpense(tx, profileId, transactionId, input, ownShare, obligationProfile.timezone) : null;
      if (converted && account.id !== input.accountId) throw new ConflictException('Expense account changed');
      if (converted?.debts) return { transaction: converted.transaction, debts: converted.debts, scheduledAt: [] as Date[] };
      const transactionInput = {
        accountId: input.accountId,
        categoryId: input.categoryId,
        type: 'EXPENSE' as const,
        amount: new Prisma.Decimal(input.amount).toFixed(),
        economicAmount: ownShare,
        necessity: input.necessity,
        description: input.description,
        occurredAt: input.occurredAt,
      };
      const transaction = converted?.transaction ?? await this.ledger.createTransactionInTransaction(
        tx, profile, transactionInput, 'MINI_APP', undefined,
        await this.ledger.prepareTransactionWriteContext(tx, profileId, [transactionInput], rates!),
      );
      const debts: Array<ReturnType<typeof financeDebtView>> = [];
      const debtGrowths: NonNullable<typeof transaction.debtGrowths> = [];
      const scheduledAt: Date[] = [];
      for (const participant of participants) {
        const debt = participant.debtId
          ? await growFinanceReceivable(tx, {
              profileId,
              debtId: participant.debtId,
              transactionId: transaction.id,
              currency: transaction.currency,
              amount: participant.amountValue,
            })
          : await tx.financeDebt.create({
              data: {
                profileId,
                accountId: account.id,
                direction: 'OWED_TO_ME',
                name: participant.name,
                amount: participant.amountValue,
                currency: transaction.currency,
                dueAt: financeObligationDate(
                  participant.dueDate,
                  obligationProfile.timezone,
                ),
                scheduleTimezone: obligationProfile.timezone,
                note: converted ? converted.description : input.description?.trim() || null,
                originTransactionId: transaction.id,
              },
              select: financeDebtSelect,
            });
        if (participant.debtId) {
          await this.delivery.cancelPendingInTransaction(tx, {
            financeDebtId: debt.id,
          });
          debtGrowths.push({
            debtId: debt.id,
            name: debt.name,
            amount: participant.amountValue.toString(),
          });
        }
        const schedule = await this.schedule(tx, obligationProfile, debt);
        if (schedule) scheduledAt.push(schedule);
        debts.push(financeDebtView(debt, obligationProfile.timezone));
      }
      const originatedDebtId = debts.find(
        (debt) => debt.originTransactionId === transaction.id,
      )?.id;
      return {
        transaction: {
          ...transaction,
          ...(debtGrowths.length ? { debtGrowths } : {}),
          ...(originatedDebtId ? { originatedDebtId } : {}),
        },
        debts,
        scheduledAt,
      };
    });
    const nextSchedule = result.scheduledAt.sort(
      (left, right) => left.getTime() - right.getTime(),
    )[0];
    if (nextSchedule) this.delivery.notify(nextSchedule);
    return { transaction: result.transaction, debts: result.debts };
  }

  async update(profileId: string, id: string, input: FinanceDebtInputDto) {
    const amount = this.amount(input.amount);
    const result = await this.prisma.$transaction(async (tx) => {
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
      await lockFinanceImport(tx, profileId);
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
      await lockFinanceImport(tx, profileId);
      await removeFinanceGrowthExpense(
        tx, profileId, transactionId,
        (id) => this.refreshDebtReminder(tx, profileId, id),
        debtId,
      );
    });
    await this.delivery.reschedule();
    return { deleted: true as const };
  }

  private async refreshDebtReminder(
    tx: Prisma.TransactionClient,
    profileId: string,
    debtId: string,
  ) {
    const canceled = await this.delivery.cancelPendingInTransaction(tx, { financeDebtId: debtId });
    if (canceled) {
      const remaining = await tx.financeDebt.findUniqueOrThrow({
        where: { id: debtId },
        select: financeDebtSelect,
      });
      await this.schedule(tx, await financeObligationProfile(tx, profileId), remaining);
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

  private async schedule(
    tx: Prisma.TransactionClient,
    profile: Awaited<ReturnType<typeof financeObligationProfile>>,
    debt: Prisma.FinanceDebtGetPayload<{ select: typeof financeDebtSelect }>,
  ) {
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
