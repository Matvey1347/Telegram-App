/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await -- Prisma transaction and Jest asymmetric matcher mocks are intentionally partial. */
import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPricingMode,
  TelegramAdSaleOrigin,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateTelegramAdSaleCheckoutDto, CreateTelegramAdSaleCheckoutPlacementDto } from './dto';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';

function checkoutDto(): CreateTelegramAdSaleCheckoutDto {
  return {
    advertiserName: 'Advertiser',
    origin: TelegramAdSaleOrigin.DIRECT,
    settlementCurrency: 'UAH',
    placements: [
      {
        telegramChannelId: 'channel-1',
        scheduledAt: '2026-08-25T16:00:00.000Z',
        timezone: 'Europe/Warsaw',
        pricingMode: TelegramAdPricingMode.FIXED,
        agreedPrice: 102,
        expectedViews: 569,
        recommendedPrice: 170.7,
        minimumPrice: 100,
        currency: 'UAH',
      },
    ],
    payment: {
      accountId: 'account-1',
      amount: 102,
      currency: 'UAH',
      paidAt: '2026-08-24T10:00:00.000Z',
      idempotencyKey: 'checkout-1',
    },
  };
}

const product48 = {
  id: 'product-1',
  telegramChannelId: 'channel-1',
  name: '1/48',
  topDurationMinutes: 60,
  feedDurationHours: 48,
  deleteAfterHours: 48,
  isPermanent: false,
};

function setup(overrides?: { account?: unknown }) {
  const tx = {
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramPost: {
      findFirst: jest.fn().mockResolvedValue({
        telegramChannelId: 'channel-1',
        telegramMessageId: '1',
      }),
    },
    account: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
    telegramAdSale: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest
        .fn()
        .mockResolvedValue({ id: 'sale-1', advertiserName: 'Advertiser' }),
    },
    telegramAdSalePlacement: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({
        id: 'placement-1',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal(102),
      }),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    transaction: {
      create: jest.fn().mockResolvedValue({ id: 'transaction-1' }),
    },
    telegramAdSalePayment: {
      create: jest.fn().mockResolvedValue({ id: 'payment-1' }),
    },
    telegramAdvertiser: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        id: 'advertiser-1',
        displayName: 'same_client',
        telegramUsername: 'same_client',
        companyName: null,
      }),
    },
    telegramAdvertiserContact: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
    },
    telegramAdvertiserActivity: { create: jest.fn() },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn(async () => [
      { currency: (await prisma.account.findFirst())?.currency },
    ]),
  };
  const prisma = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }),
    },
    account: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          overrides && 'account' in overrides
            ? overrides.account
            : { id: 'account-1', currency: 'UAH' },
        ),
    },
    telegramChannel: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'channel-1', currentSubscribersCount: 10_000 },
        ]),
    },
    telegramAdProduct: { findMany: jest.fn() },
    telegramPost: { findMany: jest.fn() },
    telegramChannelNetwork: { findMany: jest.fn() },
    telegramAdvertiser: { findFirst: jest.fn() },
    telegramAdSale: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramAdSalePayment: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramAdSalesWorkspaceSettings: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    workspaceMember: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'member-1',
      }),
    },
    transactionCategory: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'category-1',
        name: 'Channel Advertising Revenue',
      }),
    },
    $transaction: jest.fn(async (callback) => callback(tx)),
  };
  const workspaceService = {
    resolveAssignedMemberId: jest.fn().mockResolvedValue({
      workspaceId: 'workspace-1',
      assignedMemberId: 'member-1',
    }),
  };
  const currencyConversionService = { getRate: jest.fn().mockResolvedValue(1) };
  const financeCategoriesService = {
    ensureSystemCategories: jest.fn().mockResolvedValue(undefined),
  };
  const logger = { info: jest.fn() };
  const responseCache = { clearByPrefix: jest.fn() };
  const expectedSale = {
    id: 'sale-1',
    payments: [{ transactionId: 'transaction-1' }],
  };
  const salesService = {
    getSale: jest.fn().mockResolvedValue(expectedSale),
    recalculateAdvertiserStats: jest.fn().mockResolvedValue(undefined),
    createManagedPostFromPlacement: jest.fn(),
    scheduleSale: jest.fn(),
  };
  const service = new TelegramAdSalesCheckoutService(
    prisma as never,
    workspaceService as never,
    currencyConversionService as never,
    financeCategoriesService as never,
    logger as never,
    responseCache as never,
    salesService as never,
  );
  return { service, prisma, tx, expectedSale, salesService };
}

describe('TelegramAdSalesCheckoutService', () => {
  it('records an external sale, client and workspace income without placing ads', async () => {
    const { service, prisma, tx, salesService } = setup();
    const dto = { ...checkoutDto(), placements: [], externalChannelOwner: ' @publisher ', advertiserContact: '@same_client' };
    await service.create('user-1', dto);

    expect(tx.telegramAdSale.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        externalChannelOwner: '@publisher', externalAgreedAmount: new Prisma.Decimal(102),
        advertiserId: 'advertiser-1', status: 'COMPLETED',
      }),
    });
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'account-1', workspaceId: 'workspace-1', telegramChannelId: null,
        type: 'income', amount: new Prisma.Decimal(102),
      }),
    });
    expect(tx.telegramAdSalePayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ transactionId: 'transaction-1', allocations: { create: [] } }),
    });
    expect(tx.telegramAdSalePlacement.create).not.toHaveBeenCalled();
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
    expect(salesService.scheduleSale).not.toHaveBeenCalled();
  });

  it('rechecks the sale key under lock before recording another external payment', async () => {
    const { service, tx, salesService } = setup();
    const dto = {
      ...checkoutDto(),
      placements: [],
      externalChannelOwner: 'Publisher',
      advertiserContact: '@same_client',
    };
    tx.telegramAdSale.findFirst.mockResolvedValueOnce({ id: 'sale-1' });
    salesService.getSale.mockResolvedValue({
      id: 'sale-1',
      settlementCurrency: dto.settlementCurrency,
      externalChannelOwner: 'Publisher',
      status: 'COMPLETED',
      placements: [],
      payments: [{ ...dto.payment, notes: null, status: 'ACTIVE' }],
    });
    await service.create('user-1', dto);
    expect(tx.transaction.create).not.toHaveBeenCalled();
    expect(tx.telegramAdSale.create).not.toHaveBeenCalled();
  });

  it.each([
    ['LATER', undefined, 'LATER'],
    ['NONE', undefined, 'NONE'],
    [undefined, undefined, null],
    ['LATER', 'post-1', null],
  ] as const)('saves the plan %s of a placement with the published post %s as %s', async (postPlan, telegramPostId, saved) => {
    const { service, prisma, tx } = setup();
    const dto = checkoutDto();
    const [placement] = dto.placements;
    prisma.telegramPost.findMany.mockResolvedValue([
      { id: 'post-1', telegramChannelId: placement.telegramChannelId, postDate: new Date() },
    ]);
    await service.create('user-1', { ...dto, placements: [{ ...placement, postPlan, telegramPostId }] });
    expect(tx.telegramAdSalePlacement.create.mock.calls[0][0].data.postPlan).toBe(saved);
  });

  it('accepts only the known plans, or none', () => {
    const errors = (postPlan?: unknown) =>
      validateSync(plainToInstance(CreateTelegramAdSaleCheckoutPlacementDto, { ...checkoutDto().placements[0], postPlan }))
        .map((error) => error.property);
    expect(errors('LATER')).toEqual([]);
    expect(errors(null)).toEqual([]);
    expect(errors()).toEqual([]);
    expect(errors('SOON')).toEqual(['postPlan']);
  });

  it('rejects an external sale that has placements or lacks a client', async () => {
    const { service, prisma } = setup();
    await expect(service.create('user-1', { ...checkoutDto(), externalChannelOwner: 'Publisher' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create('user-1', { ...checkoutDto(), placements: [], externalChannelOwner: 'Publisher' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('transforms array-based checkout buttons into managed-post button rows', () => {
    const raw = checkoutDto();
    raw.placements[0].managedPostDraft = {
      title: 'Campaign',
      buttonRows: [
        [
          {
            text: 'Join course',
            url: 'https://example.com/course',
            style: 'primary',
          },
        ],
      ],
    };
    const dto = plainToInstance(CreateTelegramAdSaleCheckoutDto, raw);

    expect(
      validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).toEqual([]);
    expect(dto.placements[0].managedPostDraft?.buttonRows).toEqual([
      [
        {
          text: 'Join course',
          url: 'https://example.com/course',
          style: 'primary',
        },
      ],
    ]);
  });

  it('accepts System Bot source-text fields in every managed post draft', () => {
    const raw = checkoutDto();
    raw.placements[0].managedPostDraft = {
      title: 'Imported campaign',
      text: 'Visible campaign text',
      plainText: 'Visible campaign text',
      formattedHtml: '<b>Visible</b> campaign text',
      imageUrls: [],
      buttonRows: [],
    };
    const dto = plainToInstance(CreateTelegramAdSaleCheckoutDto, raw);

    expect(
      validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).toEqual([]);
    expect(dto.placements[0].managedPostDraft).toEqual(
      expect.objectContaining({
        plainText: 'Visible campaign text',
        formattedHtml: '<b>Visible</b> campaign text',
      }),
    );
  });

  it('accepts a four-photo System Bot album as one Ad Sale post draft', () => {
    const raw = checkoutDto();
    raw.placements[0].managedPostDraft = {
      title: 'Album campaign',
      text: 'Album caption',
      imageUrls: Array.from(
        { length: 4 },
        (_, index) => `https://cdn.test/${index}.jpg`,
      ),
      mediaItems: Array.from({ length: 4 }, (_, index) => ({
        kind: 'PHOTO',
        url: `https://cdn.test/${index}.jpg`,
        sourceMessageId: index + 10,
      })),
      buttonRows: [],
    };
    const dto = plainToInstance(CreateTelegramAdSaleCheckoutDto, raw);

    expect(
      validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).toEqual([]);
    expect(dto.placements[0].managedPostDraft?.mediaItems).toHaveLength(4);
  });

  it('reports a failed post operation and retries only unfinished workflow steps', async () => {
    const { service, salesService } = setup();
    const dto = {
      ...checkoutDto(),
      placements: [
        {
          ...checkoutDto().placements[0],
          managedPostDraft: {
            title: 'Campaign',
            text: 'Ad text',
            buttonRows: [],
          },
        },
      ],
    };
    const reserved: {
      id: string;
      placements: Array<{
        id: string;
        telegramChannelId: string;
        scheduledAt: string;
        status: string;
        managedPostId: string | null;
      }>;
    } = {
      id: 'sale-1',
      placements: [
        {
          id: 'placement-1',
          telegramChannelId: 'channel-1',
          scheduledAt: dto.placements[0].scheduledAt,
          status: 'RESERVED',
          managedPostId: null,
        },
      ],
    };
    jest.spyOn(service, 'create').mockResolvedValue(reserved as never);
    salesService.getSale.mockResolvedValue(reserved);
    salesService.createManagedPostFromPlacement.mockRejectedValueOnce(
      new Error('Telegram unavailable'),
    );
    const progress: Array<{ current: number; total: number; message: string }> =
      [];

    await expect(
      service.createWorkflow('user-1', dto, (item, current, total) =>
        progress.push({ current, total, message: item.message }),
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        summary: { total: 3, successful: 1, failed: 1, skipped: 1 },
        failures: [
          expect.objectContaining({
            placementId: 'placement-1',
            operation: 'CREATE_POST',
            message: 'Telegram unavailable',
          }),
        ],
      }),
    );
    expect(progress).toEqual([
      { current: 1, total: 3, message: 'Sale and placements saved' },
      { current: 2, total: 3, message: 'Post creation failed' },
      { current: 3, total: 3, message: 'Scheduling skipped' },
    ]);
    expect(salesService.scheduleSale).not.toHaveBeenCalled();

    reserved.placements[0].managedPostId = 'managed-post-1';
    salesService.scheduleSale.mockResolvedValueOnce({
      results: [{ placementId: 'placement-1', success: true }],
    });
    await expect(service.createWorkflow('user-1', dto)).resolves.toEqual(
      expect.objectContaining({
        summary: { total: 3, successful: 2, failed: 0, skipped: 1 },
        failures: [],
      }),
    );
    expect(salesService.createManagedPostFromPlacement).toHaveBeenCalledTimes(
      1,
    );
  });

  it('keeps inline buttons when creating a managed post during checkout', async () => {
    const { service, salesService } = setup();
    const dto = checkoutDto();
    dto.placements[0].managedPostDraft = {
      title: 'Campaign',
      text: 'Ad text',
      imageUrls: ['https://cdn.test/first.jpg', 'https://cdn.test/second.jpg'],
      mediaItems: [
        { kind: 'PHOTO', url: 'https://cdn.test/first.jpg' },
        { kind: 'PHOTO', url: 'https://cdn.test/second.jpg' },
      ],
      buttonRows: [
        [
          {
            text: 'Join course',
            url: 'https://example.com/course',
            style: 'primary',
          },
        ],
      ],
    };
    const reserved = {
      id: 'sale-1',
      payments: [{ transactionId: 'transaction-1' }],
      placements: [
        {
          id: 'placement-1',
          telegramChannelId: dto.placements[0].telegramChannelId,
          scheduledAt: dto.placements[0].scheduledAt,
          status: 'CONFIRMED',
          managedPostId: null,
        },
      ],
    };
    jest.spyOn(service, 'create').mockResolvedValue(reserved as never);
    salesService.getSale.mockResolvedValue(reserved);
    salesService.scheduleSale.mockResolvedValue({ results: [] });

    await service.createWorkflow('user-1', dto, () => undefined);

    expect(salesService.createManagedPostFromPlacement).toHaveBeenCalledWith(
      'user-1',
      'sale-1',
      'placement-1',
      expect.objectContaining({
        mediaItems: [
          { kind: 'PHOTO', url: 'https://cdn.test/first.jpg' },
          { kind: 'PHOTO', url: 'https://cdn.test/second.jpg' },
        ],
        buttonRows: [
          [
            {
              text: 'Join course',
              url: 'https://example.com/course',
              style: 'primary',
            },
          ],
        ],
      }),
    );
  });

  it('returns the existing paymentless reservation for the same workspace key', async () => {
    const { service, prisma, salesService } = setup();
    const { payment: _payment, ...reservation } = checkoutDto();
    void _payment;
    const expectedSale = {
      id: 'sale-1',
      status: 'RESERVED',
      financeSkipped: true,
      settlementCurrency: reservation.settlementCurrency,
      placements: reservation.placements,
      payments: [],
    };
    salesService.getSale.mockResolvedValue(expectedSale);
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: 'sale-1' });

    await expect(
      service.reserveWithoutPayment('user-1', {
        ...reservation,
        idempotencyKey: 'system-bot-ad-sale:workflow-1',
        financeSkipped: true,
      }),
    ).resolves.toEqual(expectedSale);

    expect(prisma.telegramAdSale.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        idempotencyKey: 'system-bot-ad-sale:workflow-1',
      },
      select: { id: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('atomically reserves a sale without Finance side effects', async () => {
    const { service, prisma, tx, expectedSale } = setup();
    const { payment: _payment, ...reservation } = checkoutDto();
    void _payment;

    await expect(
      service.reserveWithoutPayment('user-1', {
        ...reservation,
        idempotencyKey: 'system-bot-ad-sale:workflow-1',
        financeSkipped: true,
      }),
    ).resolves.toEqual(expectedSale);

    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          idempotencyKey: 'system-bot-ad-sale:workflow-1',
          financeSkipped: true,
          status: 'RESERVED',
        }),
      }),
    );
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
    expect(prisma.transactionCategory.findFirst).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
  });

  it('reserves leads at zero without an account or payment', async () => {
    const { service, prisma, tx } = setup();
    const dto = checkoutDto();
    const request = plainToInstance(CreateTelegramAdSaleCheckoutDto, {
      ...dto,
      dealKind: 'LEADS',
      payment: undefined,
      idempotencyKey: 'leads-1',
      placements: [{ ...dto.placements[0], agreedPrice: undefined }],
    });
    expect(validateSync(request, { whitelist: true })).toEqual([]);
    await service.create('user-1', request);
    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dealKind: 'LEADS',
          financeSkipped: true,
        }),
      }),
    );
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it('stores the planned lead price and count of a new leads deal without creating money', async () => {
    const { service, tx } = setup();
    const dto = checkoutDto();
    const request = plainToInstance(CreateTelegramAdSaleCheckoutDto, {
      ...dto,
      dealKind: 'LEADS',
      payment: undefined,
      idempotencyKey: 'leads-2',
      leadUnitPrice: 2.5,
      leadCount: 40,
      placements: [{ ...dto.placements[0], agreedPrice: undefined }],
    });
    expect(validateSync(request, { whitelist: true })).toEqual([]);
    await service.create('user-1', request);
    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dealKind: 'LEADS',
          leadUnitPrice: 2.5,
          leadCount: 40,
        }),
      }),
    );
    expect(tx.transaction.create).not.toHaveBeenCalled();
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    for (const bad of [
      { leadCount: 0 },
      { leadUnitPrice: -1 },
      { leadCount: 1.5 },
    ]) {
      expect(
        validateSync(
          plainToInstance(CreateTelegramAdSaleCheckoutDto, {
            ...request,
            ...bad,
          }),
          {
            whitelist: true,
          },
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it('ignores a planned lead price on an ordinary placement deal', async () => {
    const { service, tx } = setup();
    await service.create('user-1', {
      ...checkoutDto(),
      leadUnitPrice: 2,
      leadCount: 3,
    } as CreateTelegramAdSaleCheckoutDto);
    const data = (
      tx.telegramAdSale.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).not.toHaveProperty('leadUnitPrice');
    expect(data).not.toHaveProperty('leadCount');
  });

  it('creates a finance-skipped checkout without a payment', async () => {
    const { service, prisma, tx, expectedSale } = setup();
    const { payment: _payment, ...reservation } = checkoutDto();
    void _payment;

    await expect(
      service.create('user-1', {
        ...reservation,
        financeSkipped: true,
        idempotencyKey: 'web-ad-sale:free-1',
      } as CreateTelegramAdSaleCheckoutDto),
    ).resolves.toEqual(expectedSale);

    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ financeSkipped: true }),
      }),
    );
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
  });

  it('rejects an idempotency key reused for another payment amount without a write', async () => {
    const { service, prisma, salesService } = setup();
    const dto = checkoutDto();
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: 'sale-1' });
    salesService.getSale.mockResolvedValue({
      id: 'sale-1',
      status: 'RESERVED',
      settlementCurrency: dto.settlementCurrency,
      placements: dto.placements,
      payments: [
        { ...dto.payment, amount: 100, notes: null, status: 'ACTIVE' },
      ],
    });
    await expect(service.create('user-1', dto)).rejects.toThrow(
      'different or edited sale',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to send a sale again with a post the saved one does not have', async () => {
    const { service, prisma, salesService } = setup();
    const dto = checkoutDto();
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: 'sale-1' });
    const saved = {
      id: 'sale-1',
      status: 'RESERVED',
      settlementCurrency: dto.settlementCurrency,
      placements: dto.placements.map((item) => ({ ...item, telegramPostId: null })),
      payments: [{ ...dto.payment, notes: null, status: 'ACTIVE' }],
    };
    salesService.getSale.mockResolvedValue(saved);
    // The first request went out without a post and its answer was lost.
    const chosen = dto.placements.map((item, index) => index ? item : { ...item, telegramPostId: 'post-1' });
    await expect(service.create('user-1', { ...dto, placements: chosen })).rejects.toMatchObject({
      response: { code: 'AD_SALE_SAVED_WITHOUT_THIS_POST' },
    });
    // The same sale sent again is still the saved one.
    await expect(
      service.create('user-1', { ...dto, placements: dto.placements.map((item) => ({ ...item, telegramPostId: null })) }),
    ).resolves.toBe(saved);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('allocates exact decimal remainders without rounding up over the receipt', async () => {
    const { service, tx } = setup();
    const dto = checkoutDto();
    dto.payment.amount = 2.006;
    dto.placements = [
      { ...dto.placements[0], agreedPrice: 1 },
      {
        ...dto.placements[0],
        agreedPrice: 2,
        scheduledAt: '2026-08-26T16:00:00.000Z',
      },
    ];
    tx.telegramAdSalePlacement.create
      .mockResolvedValueOnce({
        id: 'placement-1',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal(1),
      })
      .mockResolvedValueOnce({
        id: 'placement-2',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal(2),
      });
    await service.create('user-1', dto);
    expect(tx.telegramAdSalePayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: new Prisma.Decimal('2.006'),
        allocations: {
          create: [
            expect.objectContaining({ amount: new Prisma.Decimal('1') }),
            expect.objectContaining({ amount: new Prisma.Decimal('1.006') }),
          ],
        },
      }),
    });
  });

  it('keeps the checkout remainder exact: prices [4e-19, 100], paid 100', async () => {
    const { service, tx } = setup();
    const dto = checkoutDto();
    dto.payment.amount = 100;
    dto.placements = [
      { ...dto.placements[0], agreedPrice: 4e-19 },
      {
        ...dto.placements[0],
        agreedPrice: 100,
        scheduledAt: '2026-08-26T16:00:00.000Z',
      },
    ];
    tx.telegramAdSalePlacement.create
      .mockResolvedValueOnce({
        id: 'placement-1',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal('4e-19'),
      })
      .mockResolvedValueOnce({
        id: 'placement-2',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal(100),
      });
    await service.create('user-1', dto);
    const [[{ data }]] = tx.telegramAdSalePayment.create.mock.calls as Array<
      [{ data: { allocations: { create: Array<{ amount: Prisma.Decimal }> } } }]
    >;
    const created = data.allocations.create;
    // A 20-digit remainder (100 - 4e-19 = 100) gave [4e-19, 100], over the receipt.
    expect(created.map((allocation) => allocation.amount.toFixed())).toEqual([
      '0.0000000000000000004',
      '99.9999999999999999996',
    ]);
  });

  it('atomically creates the reserved sale, finance transaction and payment', async () => {
    const { service, prisma, tx, expectedSale } = setup();

    await expect(service.create('user-1', checkoutDto())).resolves.toEqual(
      expectedSale,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          financeSkipped: false,
          status: 'RESERVED',
        }),
      }),
    );
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: new Prisma.Decimal(102),
        accountId: 'account-1',
        categoryId: 'category-1',
        type: 'income',
      }),
    });
    expect(tx.telegramAdSalePayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        telegramAdSaleId: 'sale-1',
        transactionId: 'transaction-1',
        allocations: {
          create: [
            expect.objectContaining({
              telegramAdSalePlacementId: 'placement-1',
            }),
          ],
        },
      }),
    });
  });

  it('links a first-time normalized Telegram client during checkout', async () => {
    const { service, tx } = setup();
    const dto = checkoutDto();
    dto.advertiserName = 'same_client';
    dto.advertiserContact = '@same_client';
    dto.createAdvertiser = true;

    await service.create('user-1', dto);

    expect(tx.telegramAdvertiserContact.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        normalizedValue: 'same_client',
        advertiserId: 'advertiser-1',
      }),
    });
    expect(tx.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ advertiserId: 'advertiser-1' }),
      }),
    );
  });

  it('allows another ad placement at an already used channel time', async () => {
    const { service, tx, expectedSale } = setup();
    tx.telegramAdSalePlacement.findFirst.mockResolvedValue({
      id: 'existing-placement',
    });

    await expect(service.create('user-1', checkoutDto())).resolves.toEqual(
      expectedSale,
    );

    expect(tx.telegramAdSalePlacement.create).toHaveBeenCalledTimes(1);
    expect(tx.telegramAdSalePlacement.findFirst).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('persists the real publication lifecycle for an existing published post', async () => {
    const { service, prisma, tx } = setup();
    const postDate = new Date('2026-08-20T09:16:00.000Z');
    prisma.telegramPost.findMany.mockResolvedValue([
      { id: 'post-1', telegramChannelId: 'channel-1', postDate },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([
      {
        id: 'format-1',
        telegramChannelId: 'channel-1',
        topDurationMinutes: 60,
        feedDurationHours: 24,
        deleteAfterHours: 24,
        isPermanent: false,
        defaultPricingMode: TelegramAdPricingMode.FIXED,
        minimumPrice: new Prisma.Decimal(100),
      },
    ]);
    tx.telegramAdSalePlacement.create.mockImplementation(
      ({ data }: { data: object }) =>
        Promise.resolve({ id: 'placement-1', deletedAt: null, ...data }),
    );
    const dto = checkoutDto();

    await service.create('user-1', {
      ...dto,
      placements: [
        {
          ...dto.placements[0],
          scheduledAt: postDate.toISOString(),
          telegramAdProductId: 'format-1',
          telegramPostId: 'post-1',
        },
      ],
    });

    expect(tx.telegramAdSalePlacement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PUBLISHED',
          telegramPostId: 'post-1',
          publishedAt: postDate,
          plannedDeleteAt: new Date('2026-08-21T09:16:00.000Z'),
        }),
      }),
    );
    expect(tx.telegramAdSalePlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'PUBLISHED' },
      }),
    );
    // The managed post of this publication takes the sold removal time.
    const [sql, ...values] = tx.$executeRaw.mock.calls.at(-1)!;
    expect(sql.join('?')).toContain('UPDATE "TelegramManagedPost"');
    expect(values).toContain(24);
  });

  it('splits one total price by channel audience with an exact payment balance', async () => {
    const { service, prisma, tx } = setup();
    prisma.telegramChannel.findMany.mockResolvedValue([
      { id: 'channel-1', currentSubscribersCount: 30_000 },
      { id: 'channel-2', currentSubscribersCount: 70_000 },
    ]);
    tx.telegramAdSalePlacement.create
      .mockResolvedValueOnce({
        id: 'placement-1',
        telegramChannelId: 'channel-1',
        agreedPrice: new Prisma.Decimal(220.5),
      })
      .mockResolvedValueOnce({
        id: 'placement-2',
        telegramChannelId: 'channel-2',
        agreedPrice: new Prisma.Decimal(514.5),
      });
    const dto = checkoutDto();

    await service.create('user-1', {
      ...dto,
      placements: [
        dto.placements[0],
        {
          ...dto.placements[0],
          telegramChannelId: 'channel-2',
          recommendedPrice: 398.3,
        },
      ],
      priceAllocation: {
        mode: 'PROPORTIONAL_BY_AUDIENCE',
        totalAmount: 735,
      },
      payment: { ...dto.payment, amount: 735 },
    });

    expect(tx.telegramAdSalePlacement.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          agreedPrice: new Prisma.Decimal(220.5),
        }),
      }),
    );
    expect(tx.telegramAdSalePlacement.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          agreedPrice: new Prisma.Decimal(514.5),
        }),
      }),
    );
    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: new Prisma.Decimal(735) }),
    });
  });

  it('accepts a split total whose share sum the browser adds with float noise', async () => {
    // Shares 0.57 + 1.34 sum to 1.9100000000000001 in JavaScript.
    const { service, prisma, tx } = setup();
    prisma.telegramChannel.findMany.mockResolvedValue([
      { id: 'channel-1', currentSubscribersCount: 30_000 },
      { id: 'channel-2', currentSubscribersCount: 70_000 },
    ]);
    tx.telegramAdSalePlacement.create
      .mockResolvedValueOnce({ id: 'placement-1', telegramChannelId: 'channel-1', agreedPrice: new Prisma.Decimal(0.57) })
      .mockResolvedValueOnce({ id: 'placement-2', telegramChannelId: 'channel-2', agreedPrice: new Prisma.Decimal(1.34) });
    const dto = checkoutDto();

    await service.create('user-1', {
      ...dto,
      placements: [
        { ...dto.placements[0], recommendedPrice: 30 },
        { ...dto.placements[0], telegramChannelId: 'channel-2', recommendedPrice: 70 },
      ],
      priceAllocation: { mode: 'PROPORTIONAL_BY_AUDIENCE', totalAmount: 1.91 },
      payment: { ...dto.payment, amount: 0.57 + 1.34 },
    });

    expect(tx.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: new Prisma.Decimal('1.91') }),
    });
  });

  it.each([
    [1.9, 1.91],
    [1.90995, 1.91],
    [1.9100001, 1.91],
    [9_999_999_999.99, 10_000_000_000],
  ])(
    'rejects a payment of %s for a requested total price of %s',
    async (amount, totalAmount) => {
      const { service, prisma } = setup();
      const dto = checkoutDto();

      await expect(
        service.create('user-1', {
          ...dto,
          priceAllocation: { mode: 'PROPORTIONAL_BY_AUDIENCE', totalAmount },
          payment: { ...dto.payment, amount },
        }),
      ).rejects.toThrow('Payment amount must equal the total placement price');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    [undefined, 60],
    [60, 60],
    [120, 120],
  ])(
    'sells 1/48 asked for with %s minutes on top as %s, at the same price',
    async (topDurationMinutes, stored) => {
      const { service, prisma, tx } = setup();
      prisma.telegramAdProduct.findMany.mockResolvedValue([product48]);
      const dto = checkoutDto();
      Object.assign(dto.placements[0], {
        telegramAdProductId: product48.id,
        topDurationMinutes,
      });

      await service.create('user-1', dto);

      const [{ data }] = tx.telegramAdSalePlacement.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).toMatchObject({
        telegramAdProductId: product48.id,
        topDurationMinutesSnapshot: stored,
        feedDurationHoursSnapshot: 48,
        deleteAfterHoursSnapshot: 48,
        agreedPrice: new Prisma.Decimal(102),
      });
    },
  );

  it('sells a feed the channel has no format for, at the price written by hand', async () => {
    const { service, tx } = setup();
    const dto = checkoutDto();
    Object.assign(dto.placements[0], {
      telegramAdProductId: null,
      feedDurationHours: 72,
      topDurationMinutes: 180,
    });

    await service.create('user-1', dto);

    const [{ data }] = tx.telegramAdSalePlacement.create.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(data).toMatchObject({
      telegramAdProductId: null,
      topDurationMinutesSnapshot: 180,
      feedDurationHoursSnapshot: 72,
      deleteAfterHoursSnapshot: 72,
      isPermanentSnapshot: false,
    });
  });

  it.each([
    [{ topDurationMinutes: 120 }, 0],
    [{ topDurationMinutes: 180 }, 0],
    [{ topDurationMinutes: 45 }, 0],
    [{ topDurationMinutes: 0 }, 1],
    [{ topDurationMinutes: 1441 }, 1],
    [{ topDurationMinutes: 90.5 }, 1],
    [{ topDurationMinutes: '120' }, 1],
    [{ feedDurationHours: 72 }, 0],
    [{ feedDurationHours: 36 }, 1],
    [{ isPermanent: true }, 0],
    [{ isPermanent: 'yes' }, 1],
  ])('validates the chosen format %j', (choice, errors) => {
    const dto = plainToInstance(CreateTelegramAdSaleCheckoutDto, {
      ...checkoutDto(),
      placements: [{ ...checkoutDto().placements[0], ...choice }],
    });

    expect(validateSync(dto)).toHaveLength(errors);
  });

  it('rejects a payment that does not match the requested total price', async () => {
    const { service, prisma } = setup();
    const dto = checkoutDto();

    await expect(
      service.create('user-1', {
        ...dto,
        priceAllocation: {
          mode: 'PROPORTIONAL_BY_AUDIENCE',
          totalAmount: 735,
        },
      }),
    ).rejects.toThrow('Payment amount must equal the total placement price');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not create a partial sale when the finance account is unavailable', async () => {
    const { service, prisma } = setup({ account: null });

    await expect(
      service.create('user-1', checkoutDto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects paid checkout with inconsistent placement currency before any sale or payment write', async () => {
    const { service, prisma } = setup();
    const dto = checkoutDto();
    dto.placements[0].currency = 'USD';
    await expect(service.create('user-1', dto)).rejects.toThrow(
      'Payment, deal settlement and placement currencies must match',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('aborts before creating a sale when the account changes after preflight', async () => {
    const { service, tx } = setup();
    tx.account.findFirst.mockResolvedValueOnce(null);
    await expect(service.create('user-1', checkoutDto())).rejects.toThrow(
      'Payment account changed',
    );
    expect(tx.telegramAdSale.create).not.toHaveBeenCalled();
    expect(tx.transaction.create).not.toHaveBeenCalled();
  });

  it('rejects a currency that differs from the selected finance account', async () => {
    const { service, prisma } = setup({
      account: { id: 'account-1', currency: 'USD' },
    });

    await expect(
      service.create('user-1', checkoutDto()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
