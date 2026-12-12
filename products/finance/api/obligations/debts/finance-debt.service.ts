import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { splitConsumerFinanceSharedExpense } from '@telegram-system/shared';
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
import { growFinanceReceivable } from './finance-debt-growth';
import { settleFinanceDebt } from './finance-debt-settlement';
import {
  financeDebtSelect,
  financeDebtView,
} from '@consumer-finance/api/obligations/finance-obligation-view';
import { financePositiveAmount } from '@consumer-finance/api/ledger/finance-positive-amount';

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
  ) {
    // The own share is derived, never trusted. A client value is only a
    // cross-check: it may differ by binary-float noise from an older cached
    // form (333.34000000000003), never by a real amount.
    const split = splitConsumerFinanceSharedExpense(
      input.amount,
      input.participants.map((participant) => participant.amount),
    );
    if (
      !split ||
      (input.ownShare != null &&
        new Prisma.Decimal(input.ownShare)
          .minus(split.ownShare)
          .abs()
          .gt(new Prisma.Decimal(input.amount).mul('1e-12')))
    )
      throw new BadRequestException(
        'Own share and participant debts must equal the paid amount',
      );
    const debtIds = input.participants.flatMap(({ debtId }) => debtId ?? []);
    if (new Set(debtIds).size !== debtIds.length)
      throw new BadRequestException(
        'An existing debt can be listed only once per shared expense',
      );
    const participants = input.participants.map((participant) => ({
      debtId: participant.debtId,
      name: participant.debtId ? '' : this.name(participant.name ?? ''),
      dueDate: participant.dueDate ?? '',
      amountValue: new Prisma.Decimal(participant.amount),
    }));

    const [profile, account] = await Promise.all([
      this.ledger.profileContext(profileId),
      this.prisma.financeAccount.findFirst({
        where: { id: input.accountId, profileId, archivedAt: null },
        select: { id: true, currency: true },
      }),
    ]);
    if (!account) throw new NotFoundException('Finance account not found');
    const rates = await this.ledger.prepareTransactionRateSource(profile, [
      { currency: account.currency, occurredAt: input.occurredAt },
    ]);
    const result = await this.prisma.$transaction(async (tx) => {
      const obligationProfile = await financeObligationProfile(tx, profileId);
      const transactionInput = {
        accountId: input.accountId,
        categoryId: input.categoryId,
        type: 'EXPENSE' as const,
        amount: input.amount.trim(),
        economicAmount: split.ownShare,
        necessity: input.necessity,
        description: input.description,
        occurredAt: input.occurredAt,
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
      );
      const debts: Array<ReturnType<typeof financeDebtView>> = [];
      const scheduledAt: Date[] = [];
      for (const participant of participants) {
        const debt = participant.debtId
          ? await growFinanceReceivable(
              tx,
              profileId,
              participant.debtId,
              participant.amountValue,
              account.currency,
            )
          : await tx.financeDebt.create({
              data: {
                profileId,
                accountId: account.id,
                direction: 'OWED_TO_ME',
                name: participant.name,
                amount: participant.amountValue,
                currency: account.currency,
                dueAt: financeObligationDate(
                  participant.dueDate,
                  obligationProfile.timezone,
                ),
                scheduleTimezone: obligationProfile.timezone,
                note: input.description?.trim() || null,
                originTransactionId: transaction.id,
              },
              select: financeDebtSelect,
            });
        // A pending reminder quotes the old balance and is replaced; one that
        // was already sent for a grown debt is not sent again.
        const remind =
          !participant.debtId ||
          (await this.delivery.cancelPendingInTransaction(tx, {
            financeDebtId: debt.id,
          })) > 0;
        const schedule = remind
          ? await this.schedule(tx, obligationProfile, debt)
          : null;
        if (schedule) scheduledAt.push(schedule);
        debts.push(financeDebtView(debt, obligationProfile.timezone));
      }
      return { transaction, debts, scheduledAt };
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
        select: financeDebtSelect,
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
    const result = await this.prisma.$transaction(async (tx) => {
      const debt = await tx.financeDebt.findFirst({
        where: { id, profileId },
        select: {
          id: true,
          originTransactionId: true,
          settlementTransactionId: true,
          version: true,
          settlementReceipts: { select: { id: true }, take: 1 },
        },
      });
      if (!debt) throw new NotFoundException('Finance debt not found');
      if (debt.settlementReceipts?.length)
        throw new ConflictException(
          'Debt with settlement history cannot be deleted',
        );

      const otherOriginatedDebts = debt.originTransactionId
        ? await tx.financeDebt.count({
            where: {
              originTransactionId: debt.originTransactionId,
              id: { not: debt.id },
            },
          })
        : 0;
      const removed = await tx.financeDebt.deleteMany({
        where: { id: debt.id, profileId, version: debt.version },
      });
      if (removed.count !== 1)
        throw new ConflictException('Finance debt changed concurrently');

      const transactionIds = [
        debt.settlementTransactionId,
        otherOriginatedDebts === 0 ? debt.originTransactionId : null,
      ].filter((transactionId): transactionId is string =>
        Boolean(transactionId),
      );
      if (transactionIds.length) {
        await tx.financeTransaction.updateMany({
          where: { id: { in: transactionIds }, profileId, deletedAt: null },
          data: { deletedAt: new Date() },
        });
      }
      return { deleted: true as const };
    });
    await this.delivery.reschedule();
    return result;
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
