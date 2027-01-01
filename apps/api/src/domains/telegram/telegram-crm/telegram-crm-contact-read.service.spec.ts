import { CRM_VISIBLE_TAG_WHERE } from './telegram-crm-system-tags.service';
import { Prisma } from '@prisma/client';
import { TelegramCrmContactReadService } from './telegram-crm-contact-read.service';

const date = new Date('2026-08-31T12:00:00.000Z');

const contactRow = () => ({
  id: 'contact-1',
  workspaceId: 'workspace-1',
  displayName: 'Ada Client',
  companyName: null,
  telegramUsername: 'ada',
  phone: null,
  email: null,
  website: null,
  description: null,
  source: null,
  stage: 'LEAD',
  ownerMemberId: 'member-1',
  lastContactAt: date,
  lastInboundAt: date,
  lastOutboundAt: date,
  lastPurchaseAt: null,
  nextContactAt: null,
  replyAlertMutedAt: null,
  totalSalesCount: 1,
  archivedAt: null,
  createdAt: date,
  updatedAt: date,
  ownerMember: {
    id: 'member-1',
    avatarIcon: {
      id: 'owner-avatar',
      type: 'image',
      name: 'Owner avatar',
      emoji: null,
      imageUrl: 'https://cdn.example/owner.jpg',
    },
    user: { name: 'Owner', email: 'owner@example.com' },
  },
  contacts: [],
  tags: [],
  crmPeers: [
    {
      id: 'peer-1',
      telegramUserId: '42',
      username: 'ada',
      firstName: 'Ada',
      lastName: null,
      photoUrl: 'https://cdn.example/ada.jpg',
    },
  ],
  crmConversations: [
    {
      mtprotoAccount: {
        id: 'account-1',
        label: 'Manager one',
        username: 'manager_one',
        photoUrl: null,
      },
      messages: [
        {
          id: 'message-1',
          conversationId: 'conversation-1',
          direction: 'INBOUND',
          origin: 'TELEGRAM_SYNC',
          text: 'Hello',
          sentAt: date,
          readState: 'UNREAD',
        },
      ],
    },
    {
      mtprotoAccount: {
        id: 'account-2',
        label: 'Manager two',
        username: 'manager_two',
        photoUrl: null,
      },
      messages: [],
    },
  ],
  tasks: [],
  sales: [
    {
      id: 'deal-1',
      title: 'September placement',
      status: 'CONFIRMED',
      settlementCurrency: 'USD',
      _count: { placements: 2 },
      placements: [{ scheduledAt: date }],
    },
  ],
  _count: { sales: 1, crmConversations: 101 },
});

describe('TelegramCrmContactReadService', () => {
  const captureReadNoReplySql = async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 0 }]);
    const service = new TelegramCrmContactReadService(
      {
        $queryRaw: queryRaw,
        telegramAdvertiser: {
          fields: { lastInboundAt: 'lastInboundAt-field-reference' },
          findMany: jest.fn(),
          count: jest.fn().mockResolvedValue(0),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await service.list('user-1', {
      page: 1,
      pageSize: 25,
      followUpView: 'READ_NO_REPLY',
    });

    const pageQuery = queryRaw.mock.calls[0]?.[0] as Prisma.Sql;
    return {
      text: pageQuery.strings.join(' '),
      values: pageQuery.values,
    };
  };

  it('combines workspace isolation with view-own ownership scope', async () => {
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[], 0]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
    };
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      scope: jest.fn().mockResolvedValue({ assignedMemberId: 'member-1' }),
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      authorization as never,
    );

    await service.list('user-1', { page: 1, pageSize: 25 });

    expect(authorization.require).toHaveBeenCalledWith(
      'user-1',
      'adSales.crm.view',
    );
    expect(authorization.scope).toHaveBeenCalledWith(
      'user-1',
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
        }),
      }),
    );
  });

  it('does not add an owner constraint for view-all access', async () => {
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[], 0]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await service.list('user-1', { page: 1, pageSize: 25 });

    expect(
      prisma.telegramAdvertiser.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      workspaceId: 'workspace-1',
    });
  });

  it('filters contacts by selected tags but builds tag facets from the whole stage', async () => {
    const tagFindMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[], 0]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
      telegramAdvertiserTag: { findMany: tagFindMany },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await service.list('user-1', {
      page: 1,
      pageSize: 25,
      stage: 'NEW',
      tagIds: ['tag-network'],
    });

    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          stage: 'NEW',
          tags: { some: { tagId: { in: ['tag-network'] } } },
        }),
      }),
    );
    expect(tagFindMany.mock.calls[0][0].where).toMatchObject({
      advertisers: {
        some: {
          advertiser: { workspaceId: 'workspace-1', stage: 'NEW' },
        },
      },
    });
    expect(
      tagFindMany.mock.calls[0][0].where.advertisers.some.advertiser.tags,
    ).toBeUndefined();
  });

  it('filters the contact list by the explicit tagged and untagged segments', async () => {
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[], 0]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await service.list('user-1', {
      page: 1,
      pageSize: 25,
      segment: 'UNTAGGED',
    });

    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tags: { none: { tag: CRM_VISIBLE_TAG_WHERE } } }),
      }),
    );
  });

  it('offers local CRM tags independently of Telegram folders', async () => {
    const tagFindMany = jest.fn().mockResolvedValue([]);
    const service = new TelegramCrmContactReadService(
      {
        telegramAdvertiserTag: { findMany: tagFindMany },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      { ensureLocalContactTags: jest.fn() } as never,
    );

    await service.listTags('user-1');

    expect(tagFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          ...CRM_VISIBLE_TAG_WHERE,
        }),
      }),
    );
  });

  it('uses the newest unanswered outbound across all account Conversations for READ_NO_REPLY', async () => {
    const query = await captureReadNoReplySql();

    expect(query.text).toContain('conversation."contactId" = advertiser."id"');
    expect(query.text).toContain(
      'ORDER BY message."sentAt" DESC, message."id" DESC',
    );
    expect(query.text).toContain('LIMIT 1');
    expect(query.values).toEqual(
      expect.arrayContaining(['ACTIVE', 'OUTBOUND', 'READ']),
    );
  });

  it('allows an older UNKNOWN outbound when the latest unanswered outbound is READ', async () => {
    const query = await captureReadNoReplySql();

    expect(query.text).toContain(
      'OR message."sentAt" > advertiser."lastInboundAt"',
    );
    expect(query.text).not.toMatch(/message\."readState"[^)]*(?:<>|NOT)/);
  });

  it('returns compact cards with authoritative Deal aggregates independent of Contact stage', async () => {
    const row = { ...contactRow(), totalSalesCount: 0 };
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[row], 1]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([
          {
            contactId: 'contact-1',
            inboundMessageCount: 2,
            outboundMessageCount: 1,
            historyExhausted: true,
            lastInboundAt: date,
            lastOutboundAt: new Date('2026-08-31T11:00:00.000Z'),
            unreadCount: 1,
          },
        ]),
        groupBy: jest
          .fn()
          .mockResolvedValue([
            { contactId: 'contact-1', _sum: { unreadCount: 7 } },
          ]),
      },
      telegramAdSalePlacement: {
        groupBy: jest.fn().mockResolvedValue([
          {
            telegramAdSaleId: 'deal-1',
            _sum: { agreedPrice: new Prisma.Decimal(100) },
          },
        ]),
      },
      telegramAdSalePayment: {
        groupBy: jest.fn().mockResolvedValue([
          {
            telegramAdSaleId: 'deal-1',
            _sum: { amount: new Prisma.Decimal(40) },
          },
        ]),
      },
      telegramAdSale: {
        findMany: jest.fn().mockResolvedValue([
          {
            advertiserId: 'contact-1',
            advertiserTelegram: 'ada',
            advertiserTelegramSnapshot: null,
            status: 'COMPLETED',
            createdAt: date,
            placements: [
              { agreedPrice: new Prisma.Decimal(735) },
              { agreedPrice: new Prisma.Decimal(0) },
            ],
            payments: [
              {
                amount: new Prisma.Decimal(735),
                currency: 'UAH',
              },
            ],
            assignedMember: {
              id: 'member-2',
              user: { name: 'Deal owner', email: null },
              avatarIcon: null,
            },
          },
        ]),
      },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    const result = await service.list('user-1', {
      page: 1,
      pageSize: 25,
      stage: 'LEAD',
    });

    expect(result.items[0]).toMatchObject({
      stage: 'LEAD',
      isUnassignedClient: false,
      ownerMember: {
        id: 'member-1',
        name: 'Owner',
        avatarPresentation: {
          type: 'image',
          id: 'owner-avatar',
          url: 'https://cdn.example/owner.jpg',
        },
      },
      peer: { id: 'peer-1', photoUrl: 'https://cdn.example/ada.jpg' },
      activeDeal: {
        id: 'deal-1',
        placementCount: 2,
        agreedAmount: '100',
        paidAmount: '40',
        paymentStatus: 'PAID',
        scheduledAt: '2026-08-31T12:00:00.000Z',
      },
      salesSummary: {
        totalSalesCount: 1,
        paidSalesCount: 1,
        completedSalesCount: 1,
        totalPlacementsCount: 2,
        revenueByCurrency: [{ currency: 'UAH', amount: '735' }],
        lastDealAt: '2026-08-31T12:00:00.000Z',
        dealMembers: [expect.objectContaining({ id: 'member-2' })],
      },
      replySummary: {
        status: 'CONVERSATION_UNANSWERED_UNREAD',
        inboundMessageCount: 2,
        outboundMessageCount: 1,
        countsComplete: true,
        unreadCount: 1,
        muted: false,
      },
    });
    const select = prisma.telegramAdvertiser.findMany.mock.calls[0][0].select;
    expect(select.sales.where).toEqual(
      expect.objectContaining({
        status: expect.any(Object),
        placements: {
          some: {
            deletedAt: null,
            status: {
              in: ['DRAFT', 'RESERVED', 'SCHEDULED', 'PUBLISHED'],
            },
          },
        },
      }),
    );
    expect(select.crmConversations).toBeUndefined();
    expect(prisma.telegramCrmConversation.groupBy).not.toHaveBeenCalled();
  });

  it('only presents workspace and shared icons on linked promotions', async () => {
    const icons = [
      { id: 'foreign', workspaceId: 'workspace-2' },
      { id: 'local', workspaceId: 'workspace-1' },
      { id: 'shared', workspaceId: null },
    ].map((icon) => ({ ...icon, type: 'emoji', emoji: '⭐', name: icon.id }));
    const row = {
      ...contactRow(),
      telegramUsername: null,
      totalSalesCount: 0,
      sales: [],
      _count: { sales: 0 },
      crossPromotionPlans: icons.map(({ id }) => ({
        id,
        scheduledAt: date,
        publicationPost: { iconId: id },
      })),
    };
    const service = new TelegramCrmContactReadService(
      {
        $transaction: jest.fn().mockResolvedValue([[row], 1]),
        telegramAdvertiser: { findMany: jest.fn(), count: jest.fn() },
        telegramCrmConversation: {
          findMany: jest.fn().mockResolvedValue([]),
          groupBy: jest.fn().mockResolvedValue([]),
        },
        icon: {
          findMany: ({
            where,
          }: {
            where: { OR?: { workspaceId: string | null }[] };
          }) =>
            icons.filter(
              (icon) =>
                !where.OR ||
                where.OR.some(
                  (scope) => scope.workspaceId === icon.workspaceId,
                ),
            ),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    const result = await service.list('user-1', { page: 1, pageSize: 12 });
    expect(result.items[0].crossPromotions).toMatchObject([
      { id: 'foreign', iconPresentation: null },
      { id: 'local', iconPresentation: { name: 'local' } },
      { id: 'shared', iconPresentation: { name: 'shared' } },
    ]);
  });

  it('skips expensive Deal summaries for a page of contacts without Deals', async () => {
    const row = {
      ...contactRow(),
      telegramUsername: null,
      totalSalesCount: 0,
      sales: [],
      _count: { sales: 0 },
    };
    const findSales = jest.fn();
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[row], 1]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      telegramAdSale: { findMany: findSales },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    const result = await service.list('user-1', {
      page: 1,
      pageSize: 12,
      stage: 'NEW',
    });

    expect(result.items[0].salesSummary.totalSalesCount).toBe(0);
    expect(findSales).not.toHaveBeenCalled();
  });

  it('checks legacy username-linked Deals when stored counters are zero', async () => {
    const row = {
      ...contactRow(),
      totalSalesCount: 0,
      sales: [],
      _count: { sales: 0 },
    };
    const findSales = jest.fn().mockResolvedValue([]);
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[row], 1]),
      telegramAdvertiser: {
        findMany: jest.fn().mockReturnValue('rows'),
        count: jest.fn().mockReturnValue('count'),
      },
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      telegramAdSale: { findMany: findSales },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await service.list('user-1', { page: 1, pageSize: 12, stage: 'CUSTOMER' });

    expect(findSales).toHaveBeenCalledTimes(1);
    expect(findSales.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'workspace-1',
      OR: expect.arrayContaining([
        expect.objectContaining({
          advertiserId: null,
          OR: expect.arrayContaining([
            expect.objectContaining({
              advertiserTelegram: expect.objectContaining({
                in: expect.arrayContaining(['ada', '@ada']),
              }),
            }),
          ]),
        }),
      ]),
    });
  });

  it('does not expose Inbox unread to a view-own member', async () => {
    const aggregate = jest.fn().mockResolvedValue({ _sum: { unreadCount: 3 } });
    const service = new TelegramCrmContactReadService(
      { telegramCrmConversation: { aggregate } } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({ assignedMemberId: 'member-1' }),
      } as never,
    );

    await expect(service.unread('user-1')).resolves.toEqual({
      total: 3,
      contacts: 3,
      inbox: 0,
    });
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(aggregate.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'workspace-1',
      contact: { ownerMemberId: 'member-1' },
    });
  });

  it('includes Inbox unread only for view-any access', async () => {
    const aggregate = jest
      .fn()
      .mockResolvedValueOnce({ _sum: { unreadCount: 3 } })
      .mockResolvedValueOnce({ _sum: { unreadCount: 4 } });
    const service = new TelegramCrmContactReadService(
      { telegramCrmConversation: { aggregate } } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await expect(service.unread('user-1')).resolves.toEqual({
      total: 7,
      contacts: 3,
      inbox: 4,
    });
    expect(aggregate.mock.calls[1][0].where).toMatchObject({
      workspaceId: 'workspace-1',
      contactId: null,
    });
  });

  it('returns workspace-scoped Contact detail with authoritative unread and counts', async () => {
    const row = {
      ...contactRow(),
      tags: [{ tag: { id: 'tag-1', name: 'VIP', color: '#ff00ff' } }],
      _count: {
        sales: 1,
        crmConversations: 2,
        tasks: 3,
        activities: 4,
      },
    };
    const prisma = {
      telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue(row) },
      telegramAdSale: { count: jest.fn().mockResolvedValue(5) },
      telegramCrmConversation: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { unreadCount: 6 },
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          currency: 'USD',
          agreedAmount: 100,
          paidAmount: 40,
          outstandingAmount: 60,
        },
      ]),
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1', memberId: 'member-1' }),
        scope: jest.fn().mockResolvedValue({ assignedMemberId: 'member-1' }),
        can: jest.fn((_user: string, permission: string) => Promise.resolve(permission === 'adSales.sales.editOwn')),
      } as never,
    );

    const result = await service.get('user-1', 'contact-1');

    expect(result).toMatchObject({
      id: 'contact-1',
      hasScheduledTelegramMessages: false,
      unreadCount: 6,
      peers: [{ id: 'peer-1' }],
      conversationAccounts: [
        { id: 'account-1', username: 'manager_one' },
        { id: 'account-2', username: 'manager_two' },
      ],
      tags: [{ id: 'tag-1', name: 'VIP' }],
      paymentSummary: [{ currency: 'USD', outstandingAmount: '60' }],
      counts: { conversations: 2, deals: 5, openTasks: 3, activities: 4 },
    });
    expect(prisma.telegramAdvertiser.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
        },
      }),
    );
    expect(prisma.telegramCrmConversation.aggregate).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        contactId: 'contact-1',
        state: 'ACTIVE',
      },
      _sum: { unreadCount: true },
    });
    expect(prisma.telegramAdSale.count).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', advertiserId: 'contact-1', assignedMemberId: 'member-1' } });
    expect(prisma.telegramCrmConversation.count).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        contactId: 'contact-1',
        scheduledTelegramMessageIds: { isEmpty: false },
      },
    });

    prisma.telegramCrmConversation.count.mockResolvedValue(1);
    await expect(service.get('user-1', 'contact-1')).resolves.toMatchObject({
      hasScheduledTelegramMessages: true,
      counts: { conversations: 2 },
    });
  });

  it('loads chat context without Deal, payment, task, or activity aggregates', async () => {
    const row = { ...contactRow(), telegramPhotoUrl: 'data:image/webp;base64,AAAA' };
    const findFirstArgs: Array<{ where: Record<string, unknown> }> = [];
    const findFirst = jest.fn((args: { where: Record<string, unknown> }) => {
      findFirstArgs.push(args);
      return Promise.resolve(row);
    });
    const prisma = {
      telegramAdvertiser: { findFirst },
      telegramAdSale: { count: jest.fn() },
      telegramCrmConversation: { aggregate: jest.fn() },
    };
    const service = new TelegramCrmContactReadService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );

    await expect(
      service.getChatContext('user-1', 'contact-1'),
    ).resolves.toMatchObject({
      id: 'contact-1',
      displayName: 'Ada Client',
      photoUrl: 'data:image/webp;base64,AAAA',
      peers: [{ id: 'peer-1' }],
      conversationAccounts: [{ id: 'account-1' }, { id: 'account-2' }],
    });
    expect(prisma.telegramAdSale.count).not.toHaveBeenCalled();
    expect(prisma.telegramCrmConversation.aggregate).not.toHaveBeenCalled();
    expect(findFirstArgs[0].where).toEqual({
      id: 'contact-1',
      workspaceId: 'workspace-1',
    });
  });
});
