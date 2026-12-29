/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FinanceTransferService } from '@consumer-finance/api/transfers/finance-transfer.service';

jest.mock('@consumer-finance/api/portability/finance-portability-settlements', () => ({
  lockFinancePreferencesAgainstImport: jest.fn().mockResolvedValue(undefined),
}));

const date = new Date('2026-08-01T10:00:00.000Z');
const account = (
  id: string,
  currency: string,
  archivedAt: Date | null = null,
) => ({
  id,
  name: id,
  currency,
  emoji: id === 'from' ? '💳' : null,
  type: 'CARD',
  archivedAt,
});
const row = {
  id: 'transfer-1',
  fromAccountId: 'from',
  toAccountId: 'to',
  fromAmount: new Prisma.Decimal(10),
  toAmount: new Prisma.Decimal(11),
  fromCurrency: 'EUR',
  toCurrency: 'USD',
  exchangeRate: new Prisma.Decimal(1.1),
  occurredAt: date,
  description: 'Trip',
  deletedAt: null,
  fromAccount: account('from', 'EUR'),
  toAccount: account('to', 'USD'),
};

describe('FinanceTransferService', () => {
  it('rejects a transfer if an account currency changes before the write', async () => {
    const prisma: any = {
      financeProfile: { findUnique: jest.fn().mockResolvedValue({ botIntegration: { workspaceId: 'workspace-1' } }) },
      financeAccount: { findMany: jest.fn()
        .mockResolvedValueOnce([account('from', 'EUR'), account('to', 'USD')])
        .mockResolvedValueOnce([account('from', 'GBP'), account('to', 'USD')]) },
      financeTransfer: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    await expect(new FinanceTransferService(prisma, {} as never).create('profile-1', {
      fromAccountId: 'from', toAccountId: 'to', amount: '10', toAmount: '11', occurredAt: date.toISOString(),
    })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.financeTransfer.create).not.toHaveBeenCalled();
  });

  it.each([
    ['removed', [account('from', 'EUR')]],
    ['archived', [account('from', 'EUR'), account('to', 'USD', date)]],
  ])('rejects creation if the destination account was %s before the write', async (_case, current) => {
    const prisma: any = {
      financeProfile: { findUnique: jest.fn().mockResolvedValue({ botIntegration: { workspaceId: 'workspace-1' } }) },
      financeAccount: { findMany: jest.fn()
        .mockResolvedValueOnce([account('from', 'EUR'), account('to', 'USD')])
        .mockResolvedValueOnce(current) },
      financeTransfer: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    await expect(new FinanceTransferService(prisma, {} as never).create('profile-1', {
      fromAccountId: 'from', toAccountId: 'to', amount: '10', toAmount: '11', occurredAt: date.toISOString(),
    })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.financeTransfer.create).not.toHaveBeenCalled();
  });

  it('creates a cross-currency snapshot from the server rate', async () => {
    const prisma: any = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue({
          botIntegration: { workspaceId: 'workspace-1' },
        }),
      },
      financeAccount: {
        findMany: jest
          .fn()
          .mockResolvedValue([account('from', 'EUR'), account('to', 'USD')]),
      },
      financeTransfer: { create: jest.fn().mockResolvedValue(row) },
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    const conversion = {
      getRateMetadata: jest
        .fn()
        .mockResolvedValue({ available: true, rate: 1.1, rateAt: date }),
    };
    const result = await new FinanceTransferService(
      prisma,
      conversion as never,
    ).create('profile-1', {
      fromAccountId: 'from',
      toAccountId: 'to',
      amount: '10',
      occurredAt: date.toISOString(),
      description: ' Trip ',
    });
    expect(result).toMatchObject({
      fromAmount: '10',
      toAmount: '11',
      exchangeRate: '1.1',
      fromAccount: { iconPresentation: { type: 'unicode', value: '💳' } },
      toAccount: { iconPresentation: { type: 'unicode', value: '💳' } },
    });
    expect(conversion.getRateMetadata).toHaveBeenCalledWith(
      'EUR',
      'USD',
      'workspace-1',
      date,
    );
    expect(prisma.financeTransfer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          profileId: 'profile-1',
          fromCurrency: 'EUR',
          toCurrency: 'USD',
          description: 'Trip',
        }),
      }),
    );
  });

  it('records the entered destination amount without requesting a conversion rate', async () => {
    const prisma: any = {
      financeProfile: { findUnique: jest.fn().mockResolvedValue({ botIntegration: { workspaceId: 'workspace-1' } }) },
      financeAccount: { findMany: jest.fn().mockResolvedValue([account('from', 'EUR'), account('to', 'USD')]) },
      financeTransfer: { create: jest.fn().mockResolvedValue(row) },
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    const conversion = { getRateMetadata: jest.fn() };
    await new FinanceTransferService(prisma, conversion as never).create('profile-1', {
      fromAccountId: 'from', toAccountId: 'to', amount: '10', toAmount: '12.5', occurredAt: date.toISOString(),
    });
    expect(conversion.getRateMetadata).not.toHaveBeenCalled();
    expect(prisma.financeTransfer.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ toAmount: new Prisma.Decimal('12.5'), exchangeRate: new Prisma.Decimal('1.25') }),
    }));
  });

  it('rejects self transfers before doing database work', async () => {
    const service = new FinanceTransferService({} as never, {} as never);
    await expect(
      service.create('profile-1', {
        fromAccountId: 'same',
        toAccountId: 'same',
        amount: '1',
        occurredAt: date.toISOString(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows unchanged archived account references on edit but rejects switching to one', async () => {
    const prisma: any = {
      financeProfile: {
        findUnique: jest.fn().mockResolvedValue({
          botIntegration: { workspaceId: 'workspace-1' },
        }),
      },
      financeAccount: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            account('from', 'EUR', date),
            account('to', 'USD'),
          ]),
      },
      financeTransfer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'transfer-1',
          fromAccountId: 'from',
          toAccountId: 'to',
          _count: { savingsMovements: 0 },
        }),
        update: jest.fn().mockResolvedValue(row),
      },
      $executeRaw: jest.fn(),
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    const conversion = {
      getRateMetadata: jest
        .fn()
        .mockResolvedValue({ available: true, rate: 1.1, rateAt: date }),
    };
    const service = new FinanceTransferService(prisma, conversion as never);
    await expect(
      service.update('profile-1', 'transfer-1', {
        fromAccountId: 'from',
        toAccountId: 'to',
        amount: '10',
        occurredAt: date.toISOString(),
      }),
    ).resolves.toMatchObject({ id: 'transfer-1' });
    prisma.financeTransfer.findFirst.mockResolvedValue({
      id: 'transfer-1',
      fromAccountId: 'other',
      toAccountId: 'to',
      _count: { savingsMovements: 0 },
    });
    await expect(
      service.update('profile-1', 'transfer-1', {
        fromAccountId: 'from',
        toAccountId: 'to',
        amount: '10',
        occurredAt: date.toISOString(),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scopes filtered history to the profile and returns a cursor page', async () => {
    const prisma: any = {
      financeTransfer: { findMany: jest.fn().mockResolvedValue([row]) },
    };
    const result = await new FinanceTransferService(
      prisma,
      {} as never,
    ).history('profile-1', {
      accountId: 'from',
      search: 'trip',
      limit: 30,
    });
    expect(result).toMatchObject({
      items: [{ id: 'transfer-1' }],
      nextCursor: null,
    });
    expect(prisma.financeTransfer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          profileId: 'profile-1',
          deletedAt: null,
        }),
      }),
    );
  });

  it('includes a complete date-only end day and preserves timestamp precision', async () => {
    const prisma: any = {
      financeTransfer: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new FinanceTransferService(prisma, {} as never);
    await service.history('profile-1', { to: '2026-08-21', limit: 30 });
    expect(
      prisma.financeTransfer.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      occurredAt: { lt: new Date('2026-08-22T00:00:00.000Z') },
    });
    await service.history('profile-1', {
      to: '2026-08-21T18:30:00.000Z',
      limit: 30,
    });
    expect(
      prisma.financeTransfer.findMany.mock.calls[1][0].where,
    ).toMatchObject({
      occurredAt: { lte: new Date('2026-08-21T18:30:00.000Z') },
    });
  });

  it('soft-deletes only an owned transfer and returns the archived read model', async () => {
    const deleted = { ...row, deletedAt: date };
    const prisma: any = {
      financeTransfer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'transfer-1',
          _count: { savingsMovements: 0 },
        }),
        update: jest.fn().mockResolvedValue(deleted),
      },
      $executeRaw: jest.fn(),
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    await expect(
      new FinanceTransferService(prisma, {} as never).remove(
        'profile-1',
        'transfer-1',
      ),
    ).resolves.toMatchObject({ id: 'transfer-1', deletedAt: date });
    expect(prisma.financeTransfer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'transfer-1', profileId: 'profile-1', deletedAt: null },
      }),
    );
  });
});
