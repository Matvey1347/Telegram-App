import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramCrmContactCommandService } from './telegram-crm-contact-command.service';

describe('TelegramCrmContactCommandService', () => {
  const contactRow = {
    id: 'contact-1',
    workspaceId: 'workspace-1',
    displayName: 'Customer',
    companyName: null,
    telegramUsername: null,
    phone: null,
    email: null,
    website: null,
    description: null,
    source: null,
    stage: 'CUSTOMER',
    ownerMemberId: 'member-1',
    lastContactAt: null,
    lastInboundAt: null,
    lastOutboundAt: null,
    lastPurchaseAt: null,
    nextContactAt: null,
    archivedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    _count: { sales: 0 },
  };

  describe('updateTag', () => {
    const update = jest.fn();
    const authorization = {
      require: jest.fn(),
      context: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      can: jest.fn().mockResolvedValue(true),
    };
    const cache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmContactCommandService(
      { telegramAdvertiserTag: { update } } as never,
      authorization as never,
      {} as never,
      cache as never,
    );

    beforeEach(() => {
      update.mockReset();
      authorization.require.mockReset();
      cache.clearWorkspacePath.mockClear();
    });

    it('updates the existing workspace tag without changing its audience key', async () => {
      update.mockResolvedValue({
        id: 'tag-1', name: 'Partner agencies', color: '#38bdf8',
        systemKey: null, audienceKey: 'внеш', emoji: '⭐',
      });
      await expect(service.updateTag('user-1', 'tag-1', {
        name: ' Partner agencies ', color: '#38bdf8', emoji: '⭐',
      })).resolves.toMatchObject({
        id: 'tag-1', name: 'Partner agencies', assignmentMode: 'MANUAL',
        emojiPresentation: { type: 'unicode', value: '⭐' },
      });
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'tag-1', workspaceId: 'workspace-1', systemKey: null },
        data: { name: 'Partner agencies', color: '#38bdf8', emoji: '⭐' },
      }));
      expect(cache.clearWorkspacePath).toHaveBeenCalledWith('workspace-1', '/telegram-crm/contacts');
    });

    it.each([
      ['P2025', NotFoundException],
      ['P2002', ConflictException],
    ] as const)('reports %s without changing the contact cache', async (code, exception) => {
      update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError(code, {
        code, clientVersion: 'test',
      }));
      await expect(service.updateTag('user-1', 'tag-1', { name: 'Valid name' })).rejects.toBeInstanceOf(exception);
      expect(cache.clearWorkspacePath).not.toHaveBeenCalled();
    });

    it('requires permission to edit workspace-wide tags', async () => {
      authorization.require.mockRejectedValueOnce(new ForbiddenException());
      await expect(service.updateTag('user-1', 'tag-1', { name: 'Valid name' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(authorization.require).toHaveBeenCalledWith('user-1', 'adSales.crm.editAny');
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('replaces manual tags while preserving automatically managed purchase tags', async () => {
    const tx = {
      telegramAdvertiserTagAssignment: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
      },
      telegramAdvertiserTag: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'workflow-tag' }])
          .mockResolvedValueOnce([
            {
              id: 'workflow-tag',
              name: 'Mutual promotion',
              color: '#a78bfa',
              systemKey: 'WORKFLOW:MUTUAL_PROMOTION',
            },
          ]),
      },
      $transaction: jest.fn(async (work: (value: unknown) => unknown) =>
        work(tx),
      ),
    };
    const systemTags = { ensureWorkflowTags: jest.fn() };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
      {} as never,
      undefined,
      systemTags as never,
    );

    const result = await service.setTags('user-1', 'contact-1', {
      tagIds: ['workflow-tag'],
    });

    expect(tx.telegramAdvertiserTagAssignment.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          advertiserId: 'contact-1',
          tag: expect.any(Object),
        }),
      }),
    );
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'workflow-tag',
          assignmentMode: 'MANUAL',
        }),
      ]),
    );
  });

  it('rejects a tag from another workspace or an automatic tag', async () => {
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
      },
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
      {} as never,
    );

    await expect(
      service.setTags('user-1', 'contact-1', {
        tagIds: ['automatic-or-foreign-tag'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('authorizes writes against Contact ownership inside the selected workspace', async () => {
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-2',
          archivedAt: null,
        }),
        update: jest.fn(),
      },
    };
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      context: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        memberId: 'member-1',
      }),
      can: jest.fn(async (_userId: string, key: string) =>
        ['adSales.crm.editOwn'].includes(key),
      ),
      requireOwnOrAny: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const notifications = {
      contactVisibilityChanged: jest.fn(),
      invalidateVisibility: jest.fn(),
    };
    const responseCache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      authorization as never,
      notifications as never,
      responseCache as never,
    );

    await expect(
      service.update('user-1', 'contact-1', { stage: 'LEAD' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.telegramAdvertiser.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'contact-1', workspaceId: 'workspace-1' },
      }),
    );
    expect(authorization.requireOwnOrAny).toHaveBeenCalledWith(
      'user-1',
      { assignedMemberId: 'member-2' },
      'adSales.crm.editOwn',
      'adSales.crm.editAny',
    );
    expect(prisma.telegramAdvertiser.update).not.toHaveBeenCalled();
  });

  it('does not enable customer automation when the Contact becomes a Customer', async () => {
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
        update: jest.fn().mockResolvedValue(contactRow),
      },
    };
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      context: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        memberId: 'member-1',
      }),
      can: jest.fn().mockResolvedValue(true),
      requireOwnOrAny: jest.fn().mockResolvedValue(undefined),
    };
    const notifications = {
      contactVisibilityChanged: jest.fn(),
      invalidateVisibility: jest.fn(),
    };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      authorization as never,
      notifications as never,
    );

    await service.update('user-1', 'contact-1', { stage: 'CUSTOMER' });

    expect(prisma.telegramAdvertiser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stage: 'CUSTOMER', archivedAt: null },
      }),
    );
  });

  it('atomically revokes old previews and transfers pending visibility on ownership change', async () => {
    const tx = {
      telegramAdvertiser: { update: jest.fn().mockResolvedValue(contactRow) },
    };
    const prisma = {
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'member-2' }),
      },
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
      },
      $transaction: jest.fn(async (work: (value: unknown) => unknown) =>
        work(tx),
      ),
    };
    const authorization = {
      require: jest.fn(),
      context: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        memberId: 'member-1',
      }),
      can: jest.fn().mockResolvedValue(true),
      requireOwnOrAny: jest.fn(),
    };
    const notifications = {
      contactVisibilityChanged: jest.fn().mockResolvedValue(['member-1']),
      invalidateVisibility: jest.fn(),
    };
    const responseCache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      authorization as never,
      notifications as never,
      responseCache as never,
    );

    await service.update('user-1', 'contact-1', {
      ownerMemberId: 'member-2',
    });

    expect(notifications.contactVisibilityChanged).toHaveBeenCalledWith(
      tx,
      'workspace-1',
      'contact-1',
    );
    expect(notifications.invalidateVisibility).toHaveBeenCalledWith(
      'workspace-1',
      ['member-1'],
    );
    expect(tx.telegramAdvertiser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerMember: { connect: { id: 'member-2' }, disconnect: false },
        }),
      }),
    );
    expect(responseCache.clearWorkspacePath).toHaveBeenCalledWith(
      'workspace-1',
      '/telegram-crm/contacts',
    );
  });

  it('mutes only the current unanswered-message waterline inside the writable workspace', async () => {
    const telegramAdvertiser = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'contact-1',
        workspaceId: 'workspace-1',
        ownerMemberId: 'member-1',
        archivedAt: null,
      }),
      update: jest.fn().mockResolvedValue({
        id: 'contact-1',
        replyAlertMutedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    };
    const prisma = {
      telegramAdvertiser,
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([
          {
            contactId: 'contact-1',
            inboundMessageCount: 2,
            outboundMessageCount: 1,
            historyExhausted: true,
            lastInboundAt: new Date('2026-09-06T09:00:00.000Z'),
            lastOutboundAt: new Date('2026-09-06T08:00:00.000Z'),
            unreadCount: 0,
          },
        ]),
      },
    };
    const responseCache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmContactCommandService(
      prisma as never,
      {
        require: jest.fn(),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
      {} as never,
      responseCache as never,
    );

    await expect(
      service.setReplyAlertMuted('user-1', 'contact-1', { muted: true }),
    ).resolves.toMatchObject({
      replySummary: {
        status: 'CONVERSATION_UNANSWERED_READ',
        muted: true,
      },
    });
    expect(telegramAdvertiser.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'contact-1', workspaceId: 'workspace-1' },
      }),
    );
    expect(telegramAdvertiser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { replyAlertMutedAt: expect.any(Date) },
      }),
    );
    expect(responseCache.clearWorkspacePath).toHaveBeenCalledWith(
      'workspace-1',
      '/telegram-crm/contacts',
    );
  });
});
