import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrencyConversionService } from '@api/common/currency-conversion.service';
import { PrismaService } from '@api/prisma/prisma.service';
import type {
  CreateFinanceTransferDto,
  FinanceTransferQueryDto,
  UpdateFinanceTransferDto,
} from '@consumer-finance/api/http/finance.dto';
import { financeTransferSavingsLinkLockKey } from '@consumer-finance/api/assets/finance-asset-locks';
import { lockFinancePreferencesAgainstImport } from '@consumer-finance/api/portability/finance-portability-settlements';
import {
  financeAccountEmoji,
  financeIconPresentation,
} from '@consumer-finance/api/catalog/finance-entity-emoji';
import {
  financeHistoryDateRange,
  financeOccurredAtFilter,
} from '@consumer-finance/api/ledger/finance-history-date-range';

const transferSelect = {
  id: true,
  fromAccountId: true,
  toAccountId: true,
  fromAmount: true,
  toAmount: true,
  fromCurrency: true,
  toCurrency: true,
  exchangeRate: true,
  occurredAt: true,
  description: true,
  deletedAt: true,
  fromAccount: {
    select: { id: true, name: true, currency: true, emoji: true, type: true },
  },
  toAccount: {
    select: { id: true, name: true, currency: true, emoji: true, type: true },
  },
} satisfies Prisma.FinanceTransferSelect;

@Injectable()
export class FinanceTransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  async history(
    profileId: string,
    query: FinanceTransferQueryDto,
    timezone = 'UTC',
  ) {
    const range = financeHistoryDateRange(query.from, query.to, timezone);
    const search = query.search?.trim();
    const rows = await this.prisma.financeTransfer.findMany({
      where: {
        profileId,
        deletedAt: null,
        ...(query.accountId
          ? {
              OR: [
                { fromAccountId: query.accountId },
                { toAccountId: query.accountId },
              ],
            }
          : {}),
        ...financeOccurredAtFilter(range),
        ...(search
          ? { description: { contains: search, mode: 'insensitive' } }
          : {}),
      },
      select: transferSelect,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      cursor: query.cursor ? { id: query.cursor } : undefined,
      skip: query.cursor ? 1 : 0,
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit).map((row) => this.view(row));
    return { items, nextCursor: hasMore ? items.at(-1)?.id || null : null };
  }

  create(profileId: string, dto: CreateFinanceTransferDto, id?: string) {
    return this.createTransfer(profileId, dto, id);
  }

  async update(profileId: string, id: string, dto: UpdateFinanceTransferDto) {
    const prepared = await this.prepare(profileId, dto);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await this.lockSavingsLink(tx, profileId, id);
      const existing = await tx.financeTransfer.findFirst({
        where: { id, profileId, deletedAt: null },
        select: {
          id: true,
          fromAccountId: true,
          toAccountId: true,
          _count: { select: { savingsMovements: true } },
        },
      });
      if (!existing) throw new NotFoundException('Finance transfer not found');
      if (existing._count.savingsMovements)
        throw new ConflictException(
          'A transfer linked to savings history cannot be changed',
        );
      await this.assertPreparedAccounts(tx, profileId, prepared, existing);
      return tx.financeTransfer.update({
        where: { id: existing.id },
        data: prepared.data,
        select: transferSelect,
      });
    });
    return this.view(row);
  }

  private async createTransfer(
    profileId: string,
    dto: CreateFinanceTransferDto,
    id?: string,
  ) {
    const prepared = await this.prepare(profileId, dto);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await this.assertPreparedAccounts(tx, profileId, prepared, null);
      return tx.financeTransfer.create({
        data: { ...(id ? { id } : {}), profileId, ...prepared.data },
        select: transferSelect,
      });
    });
    return this.view(row);
  }

  private async prepare(profileId: string, dto: CreateFinanceTransferDto) {
    if (dto.fromAccountId === dto.toAccountId)
      throw new BadRequestException('Transfer accounts must be different');
    const amount = this.positive(dto.amount);
    const occurredAt = new Date(dto.occurredAt);
    const profile = await this.prisma.financeProfile.findUnique({
      where: { id: profileId },
      select: { botIntegration: { select: { workspaceId: true } } },
    });
    if (!profile) throw new NotFoundException('Finance profile not found');
    const accounts = await this.prisma.financeAccount.findMany({
      where: { profileId, id: { in: [dto.fromAccountId, dto.toAccountId] } },
      select: { id: true, name: true, currency: true, archivedAt: true },
    });
    const from = accounts.find((account) => account.id === dto.fromAccountId);
    const to = accounts.find((account) => account.id === dto.toAccountId);
    if (!from || !to)
      throw new NotFoundException('Finance transfer account not found');
    const destinationAmount = dto.toAmount
      ? this.positive(dto.toAmount)
      : null;
    const rateResult = destinationAmount
      ? null
      : await this.conversion.getRateMetadata(
          from.currency,
          to.currency,
          profile.botIntegration.workspaceId,
          this.rateDateForWrite(occurredAt),
        );
    if (rateResult && !rateResult.available)
      throw new BadRequestException({
        code: rateResult.code,
        message: rateResult.message,
      });
    const toAmount = destinationAmount ?? amount.mul(rateResult!.rate).toDecimalPlaces(2);
    const exchangeRate = toAmount.div(amount);
    return {
      fromArchived: Boolean(from.archivedAt),
      toArchived: Boolean(to.archivedAt),
      data: {
        fromAccountId: from.id,
        toAccountId: to.id,
        fromAmount: amount,
        fromCurrency: from.currency,
        toAmount,
        toCurrency: to.currency,
        exchangeRate,
        occurredAt,
        description: dto.description?.trim() || null,
      },
    };
  }

  async remove(profileId: string, id: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await this.lockSavingsLink(tx, profileId, id);
      const existing = await tx.financeTransfer.findFirst({
        where: { id, profileId, deletedAt: null },
        select: { id: true, _count: { select: { savingsMovements: true } } },
      });
      if (!existing) throw new NotFoundException('Finance transfer not found');
      if (existing._count.savingsMovements)
        throw new ConflictException(
          'A transfer linked to savings history cannot be deleted',
        );
      return tx.financeTransfer.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
        select: transferSelect,
      });
    });
    return this.view(row);
  }

  private async assertPreparedAccounts(
    tx: Prisma.TransactionClient,
    profileId: string,
    prepared: Awaited<ReturnType<FinanceTransferService['prepare']>>,
    existing: { fromAccountId: string; toAccountId: string } | null,
  ) {
    const accounts = await tx.financeAccount.findMany({
      where: { profileId, id: { in: [prepared.data.fromAccountId, prepared.data.toAccountId] } },
      select: { id: true, currency: true, archivedAt: true },
    });
    const from = accounts.find((account) => account.id === prepared.data.fromAccountId);
    const to = accounts.find((account) => account.id === prepared.data.toAccountId);
    if (!from || !to) throw new NotFoundException('Finance transfer account not found');
    if (from.currency !== prepared.data.fromCurrency || to.currency !== prepared.data.toCurrency)
      throw new ConflictException('Finance transfer accounts changed; please retry');
    this.assertArchivedReferences({
      ...prepared, fromArchived: Boolean(from.archivedAt), toArchived: Boolean(to.archivedAt),
    }, existing);
  }

  private assertArchivedReferences(
    prepared: {
      fromArchived: boolean;
      toArchived: boolean;
      data: {
        fromAccountId: string;
        toAccountId: string;
      };
    },
    existing: { fromAccountId: string; toAccountId: string } | null,
  ) {
    if (
      (prepared.fromArchived &&
        existing?.fromAccountId !== prepared.data.fromAccountId) ||
      (prepared.toArchived &&
        existing?.toAccountId !== prepared.data.toAccountId)
    )
      throw new NotFoundException('Finance transfer account not found');
  }

  private async lockSavingsLink(
    tx: Prisma.TransactionClient,
    profileId: string,
    transferId: string,
  ) {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${financeTransferSavingsLinkLockKey(profileId, transferId)}, 0))`,
    );
  }

  private positive(value: string) {
    try {
      const amount = new Prisma.Decimal(value);
      if (!amount.isFinite() || amount.lte(0)) throw new Error();
      return amount;
    } catch {
      throw new BadRequestException('amount must be a positive decimal');
    }
  }

  private rateDateForWrite(occurredAt: Date) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    return occurredAt < today ? occurredAt : undefined;
  }

  private view<
    T extends {
      fromAmount: Prisma.Decimal;
      toAmount: Prisma.Decimal;
      exchangeRate: Prisma.Decimal | null;
      fromAccount: {
        id: string;
        name: string;
        currency: string;
        emoji: string | null;
        type: string;
      };
      toAccount: {
        id: string;
        name: string;
        currency: string;
        emoji: string | null;
        type: string;
      };
    },
  >(row: T) {
    const { fromAccount, toAccount, ...fields } = row;
    return {
      ...fields,
      fromAccount: {
        id: fromAccount.id,
        name: fromAccount.name,
        currency: fromAccount.currency,
        iconPresentation: financeIconPresentation(
          fromAccount.emoji,
          financeAccountEmoji(fromAccount.type),
        ),
      },
      toAccount: {
        id: toAccount.id,
        name: toAccount.name,
        currency: toAccount.currency,
        iconPresentation: financeIconPresentation(
          toAccount.emoji,
          financeAccountEmoji(toAccount.type),
        ),
      },
      fromAmount: row.fromAmount.toString(),
      toAmount: row.toAmount.toString(),
      exchangeRate:
        row.exchangeRate?.toString() ||
        row.toAmount.div(row.fromAmount).toString(),
    };
  }
}
