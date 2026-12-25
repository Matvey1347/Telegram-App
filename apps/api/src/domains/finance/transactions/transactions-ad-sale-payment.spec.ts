import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionsService } from './transactions.service';
import { getTransactionAdSalePayment } from './transaction-ad-sale-read-model';
import { paymentInclude } from '../../telegram/telegram-ad-sales/telegram-ad-sale-payment-write';

const dec = (value: number) => new Prisma.Decimal(value);

function fixture() {
  const paidAt = new Date('2026-10-23T12:00:00Z');
  const allocations = [200, 200, 200].map((amount, index) => ({
    id: `allocation-${index}`,
    workspaceId: 'workspace',
    amount: dec(amount),
    currency: 'PLN',
    placement: {
      id: `placement-${index}`,
      workspaceId: 'workspace',
      telegramAdSaleId: 'sale',
      telegramChannelId: `channel-${index}`,
      currency: 'PLN',
      telegramChannel: {
        id: `channel-${index}`,
        title: `Channel ${index}`,
        workspaceId: 'workspace',
      },
      scheduledAt: new Date(`2026-10-${25 + index}T12:00:00Z`),
      publishedAt: index === 0 ? new Date('2026-10-26T00:10:00Z') : null,
      status: index === 0 ? 'PUBLISHED' : 'SCHEDULED',
    },
  }));
  const payment = {
    id: 'payment',
    workspaceId: 'workspace',
    telegramAdSaleId: 'sale',
    accountId: 'account',
    status: 'ACTIVE',
    amount: dec(600),
    amountInPrimaryCurrency: dec(144),
    exchangeRateToPrimary: dec(0.24),
    currency: 'PLN',
    paidAt,
    transactionId: 'receipt',
    updatedAt: paidAt,
    sale: {
      id: 'sale',
      title: 'Multi-placement ad sale',
      settlementCurrency: 'PLN',
      workspaceId: 'workspace',
    },
    account: { id: 'account', workspaceId: 'workspace', currency: 'PLN' },
    allocations,
  };
  const transaction = {
    id: 'receipt',
    workspaceId: 'workspace',
    accountId: 'account',
    telegramChannelId: null,
    date: paidAt,
    currency: 'PLN',
    type: 'income',
    amount: dec(600),
    amountInPrimaryCurrency: dec(144),
    exchangeRateToPrimary: dec(0.24),
    description: 'before',
    telegramAdSalePayment: payment,
    telegramAdSalePaymentReversal: null,
  };
  return { transaction, payment };
}

function serviceFixture() {
  const { transaction, payment } = fixture();
  const prisma = {
    transaction: {
      findFirst: jest.fn().mockResolvedValue(transaction),
      update: jest
        .fn()
        .mockResolvedValue({ ...transaction, description: 'after' }),
    },
    telegramAdSalePayment: {
      update: jest.fn().mockResolvedValue({ ...payment, notes: 'after' }),
    },
    $transaction: jest
      .fn()
      .mockImplementation((callback: (tx: unknown) => unknown) =>
        callback(prisma),
      ),
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
  };
  const authorization = {
    requireOwnOrAny: jest.fn().mockResolvedValue(undefined),
  };
  const conversion = { getRate: jest.fn() };
  const service = new TransactionsService(
    prisma as never,
    workspace as never,
    conversion as never,
    { ensureSystemCategories: jest.fn() } as never,
    authorization as never,
  );
  return { service, prisma, authorization, conversion, transaction, payment };
}

describe('linked ad sale transactions', () => {
  it('tells a deal without a name from a deal named «Ad sale»', () => {
    const { transaction, payment } = fixture();
    payment.sale.title = 'Ad sale';
    expect(
      getTransactionAdSalePayment(transaction as never),
    ).not.toHaveProperty('untitled');
    payment.sale.title = null as never;
    expect(getTransactionAdSalePayment(transaction as never)).toMatchObject({
      saleTitle: 'Ad sale',
      untitled: true,
    });
  });

  describe('client in the list', () => {
    const view = 'adSales.sales.view';
    const own = 'adSales.sales.editOwn';
    const any = 'adSales.sales.editAny';
    async function listed(
      permissions: string[],
      sale: Record<string, unknown> = {},
      reversal = false,
    ) {
      const { transaction, payment } = fixture();
      Object.assign(payment.sale, {
        dealKind: 'LEADS',
        advertiserNameSnapshot: '@Anna K.',
        advertiserName: '@Anna old',
        assignedMemberId: 'me',
        ...sale,
      });
      if (reversal)
        Object.assign(transaction, {
          type: 'expense',
          telegramAdSalePayment: null,
          telegramAdSalePaymentReversal: payment,
        });
      const service = new TransactionsService(
        {
          transaction: { findMany: jest.fn(), count: jest.fn() },
          $transaction: jest.fn().mockResolvedValue([[transaction], 1]),
          $queryRaw: jest.fn().mockResolvedValue([]),
        } as never,
        {} as never,
        {} as never,
        { ensureSystemCategories: jest.fn() } as never,
        {
          require: jest
            .fn()
            .mockResolvedValue({ workspaceId: 'workspace', memberId: 'me' }),
          can: jest.fn((_user: string, key: string) =>
            Promise.resolve(permissions.includes(key)),
          ),
        } as never,
      );
      const item = (await service.findAll('user')).items[0];
      return { item, whole: JSON.stringify(item) };
    }

    it.each([
      ['a viewer of all sales', [view], 'other'],
      ['an editor of any sale', [view, own, any], 'other'],
      ['the member of the deal', [view, own], 'me'],
    ])('is named for %s', async (_, permissions, assignedMemberId) => {
      const { item } = await listed(permissions, { assignedMemberId });
      expect(item.adSalePayment).toMatchObject({
        client: 'Anna K.',
        dealKind: 'LEADS',
      });
    });

    it.each([
      ['without access to sales', [], 'me', false],
      ["for another member's deal", [view, own], 'other', false],
      ['for a deal without a member', [view, own], null, false],
      ["for a reversal of another member's deal", [view, own], 'other', true],
    ])(
      'is nowhere in the operation %s',
      async (_, permissions, assignedMemberId, reversal) => {
        const { item, whole } = await listed(
          permissions,
          { assignedMemberId },
          reversal,
        );
        expect(item.adSalePayment?.kind).toBe(
          reversal ? 'reversal' : 'payment',
        );
        expect(item.adSalePayment).not.toHaveProperty('dealKind');
        expect(whole).not.toMatch(/anna/i);
      },
    );

    it.each([
      ['  ', 'Anna old'],
      ['@@', 'Anna old'],
      [null, 'Anna old'],
      [' @ Anna K. ', 'Anna K.'],
    ])(
      'reads the saved name %p as %s',
      async (advertiserNameSnapshot, client) => {
        const { item } = await listed([view], { advertiserNameSnapshot });
        expect(item.adSalePayment?.client).toBe(client);
      },
    );
  });

  it('values linked allocations by payment date and unrecognized cash by ledger date', async () => {
    const { transaction, payment } = fixture();
    transaction.date = new Date('2026-10-24T12:00:00Z');
    const prepareHistoricalRateSources = jest.fn().mockResolvedValue(new Map([
      [transaction.date.toISOString(), { getRate: () => 11 }],
      [payment.paidAt.toISOString(), { getRate: () => 10 }],
    ]));
    const service = new TransactionsService(
      {
        transaction: { findMany: async () => [transaction], count: async () => 1 },
        $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
        $queryRaw: async () => [],
      } as never,
      {} as never,
      { prepareHistoricalRateSources } as never,
      { ensureSystemCategories: jest.fn() } as never,
      { require: async () => ({ workspaceId: 'workspace' }), can: async () => false } as never,
    );

    Object.assign(transaction, {
      description: 'Sales commission paid to Mary',
      member: { user: { name: 'Mary' } },
      mutualPromotionParticipant: null,
      memberCompensationSettlement: { notes: null },
    });
    const page = await service.findAll('user', { displayCurrency: 'UAH' });
    expect(page.items[0].systemDescription).toBe(true);
    expect(page.items[0]).not.toHaveProperty('memberCompensationSettlement');
    expect(page.items[0]).not.toHaveProperty('mutualPromotionParticipant');
    expect(page.items[0].displayAmount).toEqual({ amount: '6600', currency: 'UAH' });
    expect(page.items[0].adSalePayment?.allocations[0]).toMatchObject({
      amount: 200, currency: 'PLN', displayAmount: { amount: '2000', currency: 'UAH' },
    });
    expect(page.items[0].adSalePayment?.displayUnallocatedAmount).toEqual({ amount: '6600', currency: 'UAH' });
    expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
  });

  it('rejects stale linked receipt notes before writing', async () => {
    const { service, prisma, transaction, payment } = serviceFixture();
    await expect(
      service.update('user', transaction.id, {
        description: 'stale',
        expectedUpdatedAt: new Date(
          payment.updatedAt.getTime() - 1000,
        ).toISOString(),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('edits description for a multi-channel payment without repricing or reallocating', async () => {
    const { service, prisma, conversion, transaction, payment } =
      serviceFixture();
    prisma.transaction.findFirst
      .mockResolvedValueOnce(transaction)
      .mockResolvedValueOnce({ ...transaction, description: 'after' });
    const response = await service.update('user', transaction.id, {
      description: 'after',
    });

    expect(response.description).toBe('after');
    expect(response.date).toEqual(transaction.date);
    expect(response.amount).toEqual(transaction.amount);
    expect(response.adSalePayment?.allocations).toHaveLength(3);
    expect(prisma.telegramAdSalePayment.update).toHaveBeenCalledWith({
      where: {
        id: payment.id,
        workspaceId: payment.workspaceId,
        telegramAdSaleId: payment.telegramAdSaleId,
        updatedAt: payment.updatedAt,
        status: 'ACTIVE',
        AND: { reversalTransactionId: null },
      },
      data: { notes: 'after', updatedAt: expect.any(Date) as Date },
      include: paymentInclude,
    });
    expect(prisma.transaction.update).toHaveBeenCalledWith({
      where: {
        id: transaction.id,
        workspaceId: transaction.workspaceId,
        deletedAt: null,
      },
      data: { description: 'after' },
    });
    expect(conversion.getRate).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects monetary and channel edits, and generic deletion, preserving links', async () => {
    const { service, prisma, transaction } = serviceFixture();
    await expect(
      service.update('user', transaction.id, { amount: 500 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('user', transaction.id, {
        telegramChannelId: 'unrelated-channel',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.remove('user', transaction.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('denies changes without edit permissions or outside the workspace', async () => {
    const { service, prisma, authorization, transaction } = serviceFixture();
    authorization.requireOwnOrAny.mockRejectedValueOnce(
      new ForbiddenException(),
    );
    await expect(
      service.update('user', transaction.id, { description: 'after' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    prisma.transaction.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.update('user', transaction.id, { description: 'after' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.transaction.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: transaction.id,
          workspaceId: 'workspace',
          deletedAt: null,
        },
      }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not change the cash receipt when its payment changed concurrently', async () => {
    const { service, prisma, transaction } = serviceFixture();
    prisma.telegramAdSalePayment.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError(
        'no row matches the expected version',
        { clientVersion: 'test', code: 'P2025' },
      ),
    );
    await expect(
      service.update('user', transaction.id, { description: 'after' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.transaction.update).not.toHaveBeenCalled();
  });

  it('does not edit a voided receipt or its reversal', async () => {
    const { service, prisma, transaction, payment } = serviceFixture();
    prisma.transaction.findFirst
      .mockResolvedValueOnce({
        ...transaction,
        telegramAdSalePayment: { ...payment, status: 'VOIDED' },
      })
      .mockResolvedValueOnce({
        ...transaction,
        telegramAdSalePayment: null,
        telegramAdSalePaymentReversal: { id: payment.id },
      });
    await expect(
      service.update('user', transaction.id, { description: 'after' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('user', transaction.id, { description: 'after' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('presents dates independently from the cash receipt and follows a reschedule', () => {
    const { transaction, payment } = fixture();
    const initial = getTransactionAdSalePayment(transaction as never);
    expect(initial?.paidAt).toBe(transaction.date.toISOString());
    expect(
      initial?.allocations.map((allocation) => [
        allocation.date,
        allocation.amount,
        allocation.confirmed,
      ]),
    ).toEqual([
      ['2026-10-26T00:10:00.000Z', 200, true],
      ['2026-10-26T12:00:00.000Z', 200, false],
      ['2026-10-27T12:00:00.000Z', 200, false],
    ]);
    expect(initial?.unallocatedAmount).toBe(0);
    payment.allocations[1].placement.scheduledAt = new Date(
      '2026-11-02T12:00:00Z',
    );
    payment.allocations[2].placement.status = 'CANCELLED';
    const rescheduled = getTransactionAdSalePayment(transaction as never);
    expect(rescheduled?.allocations[1]).toMatchObject({
      date: '2026-11-02T12:00:00.000Z',
      recognized: true,
    });
    expect(rescheduled?.allocations[2].recognized).toBe(false);
    expect(rescheduled?.unallocatedAmount).toBe(200);
  });

  it('reports ambiguous over-allocation as unallocated cash, without guessed recognition', () => {
    const { transaction, payment } = fixture();
    payment.allocations[0].amount = dec(300);
    const result = getTransactionAdSalePayment(transaction as never);
    expect(result?.unallocatedAmount).toBe(600);
    expect(
      result?.allocations.every((allocation) => !allocation.recognized),
    ).toBe(true);
  });
});
