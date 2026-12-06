/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await -- Prisma transaction and Jest asymmetric matcher mocks are intentionally partial. */
import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdPricingMode,
  TelegramAdSaleOrigin,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateTelegramAdSaleCheckoutDto } from './dto';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { checkoutWorkflowRequestFingerprint } from './telegram-ad-sales-checkout-workflow-binding';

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

function checkoutWithSharedInstant() {
  const checkout = checkoutDto();
  const [placement] = checkout.placements;
  if (!checkout.payment)
    throw new Error('Expected the checkout payment fixture');
  const payment = { ...checkout.payment, amount: 2 * placement.agreedPrice };
  const placements = [
    {
      ...placement,
      scheduledAt: '2026-08-25T18:00:00+02:00',
      managedPostDraft: {
        title: 'First creative',
        text: 'First post',
        buttonRows: [],
      },
    },
    {
      ...placement,
      scheduledAt: '2026-08-25T12:00:00-04:00',
      managedPostDraft: {
        title: 'Second creative',
        text: 'Second post',
        buttonRows: [],
      },
    },
  ];
  const placementIds = ['first-reservation', 'second-reservation'];
  const reserved = {
    id: 'sale-1',
    status: 'RESERVED',
    createdByUserId: 'user-1',
    settlementCurrency: checkout.settlementCurrency,
    placements: placementIds
      .map((id) => ({
        id,
        telegramChannelId: placement.telegramChannelId,
        scheduledAt: placement.scheduledAt,
        status: 'RESERVED',
        managedPostId: null,
        agreedPrice: placement.agreedPrice,
        currency: placement.currency,
      }))
      .reverse(),
    payments: [{ ...payment, notes: null, status: 'ACTIVE' }],
  };
  return { dto: { ...checkout, placements, payment }, placementIds, reserved };
}

function setup(overrides?: { account?: unknown }) {
  const tx = {
    account: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
    telegramAdSale: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest
        .fn()
        .mockResolvedValue({ id: 'sale-1', advertiserName: 'Advertiser' }),
    },
    telegramAdSalePlacement: {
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
    telegramAdSaleCheckoutWorkflowBinding: {
      create: jest
        .fn<
          Promise<unknown>,
          [
            {
              data: Prisma.TelegramAdSaleCheckoutWorkflowBindingUncheckedCreateInput;
            },
          ]
        >()
        .mockResolvedValue({}),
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
    telegramAdSaleCheckoutWorkflowBinding: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    telegramAdSaleCheckoutOperation: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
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

function persistedWorkflowBinding(
  dto: CreateTelegramAdSaleCheckoutDto,
  placementIds: string[],
) {
  return {
    actorUserId: 'user-1',
    requestFingerprint: checkoutWorkflowRequestFingerprint({
      ...dto,
      financeSkipped: false,
      idempotencyKey: dto.payment.idempotencyKey ?? undefined,
    }),
    placementIds,
  };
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

  it.each(['2026-08-25T18:00:00+02:00', '2026-08-25T12:00:00-04:00'])(
    'schedules the reserved placement for the same accepted instant expressed as %s',
    async (scheduledAt) => {
      const { service, salesService } = setup();
      const base = checkoutDto();
      const draft = { title: 'Campaign', text: 'Ad text', buttonRows: [] };
      const dto = {
        ...base,
        placements: [{
          ...base.placements[0], scheduledAt, managedPostDraft: draft,
        }],
      };
      const reserved = {
        id: 'sale-1',
        placements: [{
          id: 'placement-1',
          telegramChannelId: base.placements[0].telegramChannelId,
          scheduledAt: base.placements[0].scheduledAt,
          status: 'RESERVED',
          managedPostId: null,
        }],
      };
      jest.spyOn(service, 'create').mockResolvedValue(reserved as never);
      salesService.getSale.mockResolvedValue(reserved);
      salesService.scheduleSale.mockResolvedValue({
        results: [{ placementId: 'placement-1', success: true }],
      });

      await expect(service.createWorkflow('user-1', dto)).resolves.toMatchObject({
        summary: { total: 3, successful: 3, failed: 0, skipped: 0 },
      });
      expect(salesService.createManagedPostFromPlacement).toHaveBeenCalledWith(
        'user-1', 'sale-1', 'placement-1', draft,
      );
      expect(salesService.scheduleSale).toHaveBeenCalledWith('user-1', 'sale-1', {
        placements: [{ placementId: 'placement-1' }],
      });
    },
  );

  it('uses the committed input-order IDs for distinct creatives at one canonical slot', async () => {
    const { service, salesService, tx } = setup();
    const { dto, placementIds, reserved } = checkoutWithSharedInstant();
    for (const id of placementIds) {
      tx.telegramAdSalePlacement.create.mockResolvedValueOnce({
        id,
        telegramChannelId: dto.placements[0].telegramChannelId,
        agreedPrice: new Prisma.Decimal(dto.placements[0].agreedPrice),
      });
    }
    salesService.getSale.mockResolvedValue(reserved);
    salesService.scheduleSale.mockResolvedValue({
      results: placementIds.map((placementId) => ({
        placementId,
        success: true,
      })),
    });

    await expect(service.createWorkflow('user-1', dto)).resolves.toMatchObject({
      summary: { total: 5, successful: 5, failed: 0, skipped: 0 },
      failures: [],
    });
    expect(salesService.createManagedPostFromPlacement.mock.calls).toEqual(
      placementIds.map((id, index) => [
        'user-1',
        reserved.id,
        id,
        dto.placements[index].managedPostDraft,
      ]),
    );
    expect(salesService.scheduleSale).toHaveBeenCalledTimes(1);
    expect(salesService.scheduleSale).toHaveBeenCalledWith(
      'user-1',
      reserved.id,
      {
        placements: placementIds.map((placementId) => ({ placementId })),
      },
    );
    expect(tx.telegramAdSalePayment.create).toHaveBeenCalledTimes(1);
  });

  it('recovers original placement IDs in another instance after checkout commits and the response is lost', async () => {
    const writer = setup();
    const reader = setup();
    const { dto, placementIds, reserved } = checkoutWithSharedInstant();
    for (const id of placementIds) {
      writer.tx.telegramAdSalePlacement.create.mockResolvedValueOnce({
        id,
        telegramChannelId: dto.placements[0].telegramChannelId,
        agreedPrice: new Prisma.Decimal(dto.placements[0].agreedPrice),
      });
    }
    writer.salesService.getSale.mockRejectedValueOnce(
      new Error('Checkout response was lost'),
    );

    await expect(writer.service.createWorkflow('user-1', dto)).rejects.toThrow(
      'Checkout response was lost',
    );
    const write = writer.tx.telegramAdSaleCheckoutWorkflowBinding.create;
    expect(write).toHaveBeenCalledTimes(1);
    expect(writer.tx.telegramAdSalePayment.create).toHaveBeenCalledTimes(1);
    expect(write.mock.invocationCallOrder[0]).toBeGreaterThan(
      writer.tx.telegramAdSalePayment.create.mock.invocationCallOrder[0],
    );
    const { data: binding } = write.mock.calls[0][0];
    expect(binding).toEqual({
      telegramAdSaleId: reserved.id,
      workspaceId: 'workspace-1',
      ...persistedWorkflowBinding(dto, placementIds),
    });
    expect(
      writer.salesService.createManagedPostFromPlacement,
    ).not.toHaveBeenCalled();

    reader.prisma.telegramAdSale.findFirst.mockResolvedValue({
      id: reserved.id,
    });
    reader.prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique.mockResolvedValue(
      binding,
    );
    reader.salesService.getSale.mockResolvedValue(reserved);
    reader.salesService.scheduleSale.mockResolvedValue({
      results: placementIds.map((placementId) => ({
        placementId,
        success: true,
      })),
    });
    const equivalent = {
      ...dto,
      placements: dto.placements.map((placement) => ({
        ...placement,
        scheduledAt: new Date(placement.scheduledAt).toISOString(),
      })),
    };
    await expect(
      reader.service.createWorkflow('user-1', equivalent),
    ).resolves.toMatchObject({
      summary: { total: 5, successful: 5, failed: 0, skipped: 0 },
      failures: [],
    });
    expect(reader.prisma.$transaction).not.toHaveBeenCalled();
    expect(reader.tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    expect(
      reader.salesService.createManagedPostFromPlacement.mock.calls,
    ).toEqual(
      placementIds.map((id, index) => [
        'user-1',
        reserved.id,
        id,
        dto.placements[index].managedPostDraft,
      ]),
    );
    expect(reader.salesService.scheduleSale).toHaveBeenCalledTimes(1);
    expect(reader.salesService.scheduleSale).toHaveBeenCalledWith(
      'user-1',
      reserved.id,
      { placements: placementIds.map((placementId) => ({ placementId })) },
    );
  });

  it.each(['changed draft', 'removed drafts', 'another actor'] as const)(
    'rejects a bound checkout replay with %s before performing any placement work',
    async (change) => {
      const { service, salesService, prisma, tx } = setup();
      const { dto, placementIds, reserved } = checkoutWithSharedInstant();
      prisma.telegramAdSale.findFirst.mockResolvedValue({ id: reserved.id });
      prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique.mockResolvedValue(
        persistedWorkflowBinding(dto, placementIds),
      );
      salesService.getSale.mockResolvedValue(reserved);
      if (change === 'changed draft')
        dto.placements[0].managedPostDraft.text = 'Different post';
      if (change === 'removed drafts')
        for (const placement of dto.placements)
          Reflect.deleteProperty(placement, 'managedPostDraft');
      const actor = change === 'another actor' ? 'user-2' : 'user-1';

      await expect(service.createWorkflow(actor, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(
        prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            telegramAdSaleId_workspaceId: {
              telegramAdSaleId: reserved.id,
              workspaceId: 'workspace-1',
            },
          },
        }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
      expect(
        salesService.createManagedPostFromPlacement,
      ).not.toHaveBeenCalled();
      expect(salesService.scheduleSale).not.toHaveBeenCalled();
    },
  );

  it.each(['P2002', 'P2034'])(
    'uses the same persisted binding after %s checkout recovery',
    async (code) => {
      const { service, salesService, prisma, tx } = setup();
      const { dto, placementIds, reserved } = checkoutWithSharedInstant();
      prisma.telegramAdSale.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: reserved.id });
      prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique.mockResolvedValue(
        persistedWorkflowBinding(dto, placementIds),
      );
      prisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Concurrent checkout', {
          code,
          clientVersion: 'test',
        }),
      );
      salesService.getSale.mockResolvedValue(reserved);
      salesService.scheduleSale.mockResolvedValue({
        results: placementIds.map((placementId) => ({
          placementId,
          success: true,
        })),
      });

      await expect(
        service.createWorkflow('user-1', dto),
      ).resolves.toMatchObject({
        summary: { total: 5, successful: 5, failed: 0, skipped: 0 },
        failures: [],
      });
      expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
      expect(
        tx.telegramAdSaleCheckoutWorkflowBinding.create,
      ).not.toHaveBeenCalled();
      expect(
        prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique,
      ).toHaveBeenCalledTimes(1);
      expect(salesService.createManagedPostFromPlacement.mock.calls).toEqual(
        placementIds.map((id, index) => [
          'user-1',
          reserved.id,
          id,
          dto.placements[index].managedPostDraft,
        ]),
      );
      expect(salesService.scheduleSale).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects a bound replay if two same-slot placements have exchanged prices and products', async () => {
    const { service, salesService, prisma, tx } = setup();
    const { dto, placementIds, reserved } = checkoutWithSharedInstant();
    dto.placements[0] = {
      ...dto.placements[0],
      agreedPrice: 90,
      telegramAdProductId: 'first-product',
    };
    dto.placements[1] = {
      ...dto.placements[1],
      agreedPrice: dto.payment.amount - 90,
      telegramAdProductId: 'second-product',
    };
    const changed = reserved.placements.map((row) => {
      const other = dto.placements[1 - placementIds.indexOf(row.id)];
      return {
        ...row,
        agreedPrice: other.agreedPrice,
        telegramAdProductId: other.telegramAdProductId,
      };
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: reserved.id });
    prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique.mockResolvedValue(
      persistedWorkflowBinding(dto, placementIds),
    );
    salesService.getSale.mockResolvedValue({
      ...reserved,
      placements: changed,
    });

    await expect(service.createWorkflow('user-1', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique,
    ).toHaveBeenCalledTimes(1);
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    expect(salesService.createManagedPostFromPlacement).not.toHaveBeenCalled();
    expect(salesService.scheduleSale).not.toHaveBeenCalled();
  });

  it('prevents another actor from launching a draft on an unbound historical sale', async () => {
    const { service, salesService, prisma, tx } = setup();
    const { dto, placementIds, reserved } = checkoutWithSharedInstant();
    dto.placements = dto.placements.slice(0, 1);
    dto.payment.amount = dto.placements[0].agreedPrice;
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: reserved.id });
    salesService.getSale.mockResolvedValue({
      ...reserved,
      placements: reserved.placements.filter(
        (row) => row.id === placementIds[0],
      ),
      payments: [{ ...reserved.payments[0], amount: dto.payment.amount }],
    });

    await expect(service.createWorkflow('user-2', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique,
    ).toHaveBeenCalledTimes(1);
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    expect(salesService.createManagedPostFromPlacement).not.toHaveBeenCalled();
    expect(salesService.scheduleSale).not.toHaveBeenCalled();
  });

  it('reports an ambiguous historical checkout slot without attaching or scheduling either post', async () => {
    const { service, salesService, prisma, tx } = setup();
    const { dto, reserved } = checkoutWithSharedInstant();
    prisma.telegramAdSale.findFirst.mockResolvedValue({ id: reserved.id });
    salesService.getSale.mockResolvedValue(reserved);

    await expect(service.createWorkflow('user-1', dto)).resolves.toEqual({
      sale: reserved,
      summary: { total: 5, successful: 1, failed: 2, skipped: 2 },
      failures: dto.placements.map((placement) => ({
        placementId: '',
        channelId: placement.telegramChannelId,
        operation: 'CREATE_POST',
        message: 'Reserved placement is ambiguous for this channel and time',
      })),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.telegramAdSalePayment.create).not.toHaveBeenCalled();
    expect(salesService.createManagedPostFromPlacement).not.toHaveBeenCalled();
    expect(salesService.scheduleSale).not.toHaveBeenCalled();
  });

  it('schedules the paid checkout before refreshing the advertiser and preserves the result if refresh fails', async () => {
    const { service, salesService, tx } = setup();
    const dto = checkoutDto();
    dto.advertiserContact = '@same_client';
    dto.createAdvertiser = true;
    dto.placements[0].managedPostDraft = { title: 'Campaign', text: 'Ad text', buttonRows: [] };
    const reserved = {
      id: 'sale-1',
      placements: [{
        id: 'placement-1',
        telegramChannelId: dto.placements[0].telegramChannelId,
        scheduledAt: dto.placements[0].scheduledAt,
        status: 'RESERVED',
        managedPostId: null,
      }],
    };
    const stages: string[] = [];
    salesService.getSale.mockResolvedValue(reserved);
    salesService.scheduleSale.mockImplementation(() => {
      stages.push('schedule');
      return Promise.resolve({ results: [{ placementId: 'placement-1', success: true }] });
    });
    salesService.recalculateAdvertiserStats.mockImplementation(() => {
      stages.push('advertiser refresh');
      return Promise.reject(new Error('Synthetic statistics failure'));
    });
    await expect(service.createWorkflow('user-1', dto)).resolves.toMatchObject({
      summary: { total: 3, successful: 3, failed: 0 },
    });
    expect(stages).toEqual(['schedule', 'advertiser refresh']);
    expect(tx.telegramAdSalePayment.create).toHaveBeenCalledTimes(1);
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
    expect(
      prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique,
    ).not.toHaveBeenCalled();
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
    expect(
      tx.telegramAdSaleCheckoutWorkflowBinding.create,
    ).not.toHaveBeenCalled();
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
