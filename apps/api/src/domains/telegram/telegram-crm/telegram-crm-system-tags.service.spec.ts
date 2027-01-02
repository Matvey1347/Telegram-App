import { TelegramCrmSystemTagsService } from './telegram-crm-system-tags.service';

describe('TelegramCrmSystemTagsService', () => {
  it('creates only the missing local client tags', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = {
      telegramAdvertiserTag: {
        createMany,
        findMany: jest.fn().mockResolvedValue([
          { name: 'внут', audienceKey: 'внут', systemKey: null },
          { name: 'внеш', audienceKey: 'внеш', systemKey: null },
        ]),
      },
      telegramCrmAudienceBackfillJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $executeRaw: jest.fn(),
    };
    const service = new TelegramCrmSystemTagsService({
      ...db,
      $transaction: (run: (tx: typeof db) => unknown) => run(db),
    } as never);
    const existing = {
      id: 'tag-a',
      name: 'внеш',
      audienceKey: 'внеш',
      color: null,
      emoji: null,
      systemKey: null,
    };
    await expect(
      service.ensureLocalContactTags('workspace-a', [existing]),
    ).resolves.toBe(true);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'workspace-a',
          name: 'внут',
          audienceKey: 'внут',
          color: '#a78bfa',
          position: 41,
        },
      ],
      skipDuplicates: true,
    });
    createMany.mockClear();
    await expect(
      service.ensureLocalContactTags('workspace-a', [
        { ...existing, name: 'Renamed audience' },
        { ...existing, name: 'внут', audienceKey: 'внут' },
      ]),
    ).resolves.toBe(false);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('honors a deletion committed after the preflight read', async () => {
    const createMany = jest.fn();
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTag: { createMany },
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ disabledAudienceTagKeys: ['внеш'] }),
      },
    };
    const service = new TelegramCrmSystemTagsService({
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    } as never);
    const internal = {
      id: 'tag-b',
      name: 'Internal',
      audienceKey: 'внут',
      color: null,
      emoji: null,
      systemKey: null,
    };
    await expect(
      service.ensureLocalContactTags('workspace-a', [internal]),
    ).resolves.toBe(false);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.telegramAdCrmWorkspaceSettings.findUnique.mock.invocationCallOrder[0],
    );
    expect(createMany).not.toHaveBeenCalled();
  });

  it('does not restore a built-in tag deleted in this workspace', async () => {
    const createMany = jest.fn();
    const service = new TelegramCrmSystemTagsService({
      telegramAdvertiserTag: { createMany },
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ disabledAudienceTagKeys: ['внеш'] }),
      },
    } as never);
    const internal = {
      id: 'tag-b',
      name: 'Internal',
      audienceKey: 'внут',
      color: null,
      emoji: null,
      systemKey: null,
    };
    await expect(
      service.ensureLocalContactTags('workspace-a', [internal]),
    ).resolves.toBe(false);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('creates and assigns network and channel tags for completed purchases', async () => {
    const tagFindMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'tag-channel', systemKey: 'CHANNEL:channel-1' },
        { id: 'tag-network', systemKey: 'NETWORK:network-1' },
      ]);
    const tagCreateMany = jest.fn().mockResolvedValue({ count: 2 });
    const assignmentCreateMany = jest.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      telegramAdSalePlacement: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramChannel: {
              id: 'channel-1',
              title: 'Business patterns',
              networkMembers: [],
            },
            network: { id: 'network-1', name: 'Business' },
          },
        ]),
      },
      telegramAdvertiserTag: {
        findMany: tagFindMany,
        createMany: tagCreateMany,
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        createMany: assignmentCreateMany,
      },
    };
    const service = new TelegramCrmSystemTagsService(prisma as never);

    await service.syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );

    const [tagCreate] = tagCreateMany.mock.calls[0] as unknown as [
      {
        data: Array<{ systemKey: string; name: string }>;
        skipDuplicates: boolean;
      },
    ];
    expect(tagCreate.skipDuplicates).toBe(true);
    expect(tagCreate.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          systemKey: 'NETWORK:network-1',
          name: 'Network · Business',
        }),
        expect.objectContaining({
          systemKey: 'CHANNEL:channel-1',
          name: 'Channel · Business patterns',
        }),
      ]),
    );
    const [assignmentCreate] = assignmentCreateMany.mock
      .calls[0] as unknown as [
      {
        data: Array<{
          advertiserId: string;
          tagId: string;
          workspaceId: string;
        }>;
        skipDuplicates: boolean;
      },
    ];
    expect(assignmentCreate.skipDuplicates).toBe(true);
    expect(assignmentCreate.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          advertiserId: 'advertiser-1',
          tagId: 'tag-channel',
          workspaceId: 'workspace-1',
        }),
      ]),
    );
  });

  it('does not write tags when the advertiser has no qualifying purchase', async () => {
    const prisma = {
      telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn(),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    const service = new TelegramCrmSystemTagsService(prisma as never);

    await service.syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );

    expect(prisma.telegramAdvertiserTag.createMany).not.toHaveBeenCalled();
    expect(
      prisma.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
    expect(
      prisma.telegramAdvertiserTagAssignment.deleteMany,
    ).not.toHaveBeenCalled();
  });

  it('does not replace a manually chosen audience with the purchase tag', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      telegramCrmAudienceRepairJob: {
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramCrmAudiencePurchaseRetry: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue({ purchaseTagId: 'external' }),
      },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'external',
          audienceKey: 'внеш',
          systemKey: null,
          name: 'внеш',
        }),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue({ tagId: 'manual-internal' }),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    await new TelegramCrmSystemTagsService(prisma as never).syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );
    expect(
      prisma.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
    prisma.$queryRaw.mockResolvedValue([{ locked: false }]);
    prisma.telegramAdvertiserTagAssignment.findFirst.mockClear();
    await new TelegramCrmSystemTagsService(prisma as never).syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );
    expect(
      prisma.telegramAdvertiserTagAssignment.findFirst,
    ).not.toHaveBeenCalled();
    expect(
      prisma.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
    expect(prisma.telegramCrmAudienceRepairJob.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1' },
        update: expect.objectContaining({
          revision: { increment: 1 },
        }) as unknown,
      }),
    );
    expect(prisma.telegramCrmAudiencePurchaseRetry.upsert).toHaveBeenCalled();
  });

  it('removes stale purchase tags after the last qualifying sale is cancelled', async () => {
    const prisma = {
      telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn(),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([
          {
            tagId: 'tag-network',
            tag: { systemKey: 'NETWORK:network-1' },
          },
        ]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn(),
      },
    };
    const service = new TelegramCrmSystemTagsService(prisma as never);

    await service.syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );

    expect(
      prisma.telegramAdvertiserTagAssignment.deleteMany,
    ).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        advertiserId: 'advertiser-1',
        tagId: { in: ['tag-network'] },
      },
    });
    expect(
      prisma.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
  });

  it('does not rewrite assignments that are already current', async () => {
    const prisma = {
      telegramAdSalePlacement: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramChannel: {
              id: 'channel-1',
              title: 'Business patterns',
              networkMembers: [],
            },
            network: null,
          },
        ]),
      },
      telegramAdvertiserTag: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'tag-channel',
              systemKey: 'CHANNEL:channel-1',
              name: 'Channel · Business patterns',
            },
          ])
          .mockResolvedValueOnce([{ id: 'tag-channel' }]),
        createMany: jest.fn(),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([
          {
            tagId: 'tag-channel',
            tag: { systemKey: 'CHANNEL:channel-1' },
          },
        ]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    const service = new TelegramCrmSystemTagsService(prisma as never);

    await service.syncPurchasedTags(
      'workspace-1',
      'advertiser-1',
      prisma as never,
    );

    expect(prisma.telegramAdvertiserTag.createMany).not.toHaveBeenCalled();
    expect(
      prisma.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
    expect(
      prisma.telegramAdvertiserTagAssignment.deleteMany,
    ).not.toHaveBeenCalled();
  });
});
