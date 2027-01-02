import { ConflictException, NotFoundException } from '@nestjs/common';
import { TelegramCrmInboxCommandService } from './telegram-crm-inbox-command.service';

const callArgument = (mock: { mock: { calls: unknown[][] } }): unknown =>
  mock.mock.calls[0]?.[0];

const now = new Date('2026-08-31T10:00:00.000Z');
const contact = {
  id: 'contact-1',
  workspaceId: 'workspace-1',
  displayName: 'Alice Example',
  companyName: null,
  telegramUsername: 'alice',
  phone: null,
  email: null,
  website: null,
  description: null,
  source: 'TELEGRAM_INBOX',
  stage: 'QUALIFIED',
  ownerMemberId: 'member-1',
  lastContactAt: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  lastPurchaseAt: null,
  nextContactAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
  _count: { sales: 0 },
};

describe('TelegramCrmInboxCommandService', () => {
  const authorization = {
    require: jest.fn().mockResolvedValue({
      workspaceId: 'workspace-1',
      memberId: 'member-1',
    }),
    scope: jest.fn().mockResolvedValue({}),
  };

  beforeEach(() => jest.clearAllMocks());

  it.each([false, true])('creates a separate client for a different Telegram account (handle already linked: %s)', async (handleAlreadyLinked) => {
    const tx = {
      telegramCrmPeer: {
        findFirst: jest.fn().mockResolvedValue({ id: 'peer-2', contactId: null, username: 'other', firstName: 'Example', lastName: null, telegramUserId: '43', createdAt: now, conversations: [] }),
        count: jest.fn().mockResolvedValue(1),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ id: contact.id }]),
      telegramAdvertiser: {
        findFirst: jest.fn().mockImplementation(({ where }) => Promise.resolve(
          handleAlreadyLinked || where.OR.some((identity: { displayName?: { equals: string } }) => identity.displayName?.equals === 'Example') ? contact : null,
        )),
        findUniqueOrThrow: jest.fn().mockResolvedValue(contact),
        create: jest.fn().mockResolvedValue({ ...contact, id: 'contact-2' }),
      },
      telegramCrmConversation: {
        aggregate: jest.fn().mockResolvedValue({ _max: { lastMessageAt: null, lastInboundAt: null, lastOutboundAt: null } }),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramCrmConversationTagAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (operation: (value: typeof tx) => Promise<unknown>) => operation(tx)) };
    const service = new TelegramCrmInboxCommandService(prisma as never, authorization as never, { emit: jest.fn() } as never);

    const result = await service.promote('user-1', 'peer-2', { stage: 'LEAD' });
    expect(result.contact.id).toBe('contact-2');
  });

  it('uses the unlinked username match even when a higher-ranked match belongs to another peer', async () => {
    const available = { ...contact, id: 'contact-available' };
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([{ id: available.id }]),
      telegramCrmPeer: { findFirst: jest.fn().mockResolvedValue({ id: 'peer-2', contactId: null, username: 'same', firstName: 'Example', lastName: null, telegramUserId: '43', createdAt: now, conversations: [] }), count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      telegramAdvertiser: {
        findFirst: jest.fn().mockImplementation(({ where }) => Promise.resolve(where.crmPeers?.none ? available : contact)),
        findUniqueOrThrow: jest.fn().mockResolvedValue(available), create: jest.fn(),
      },
      telegramCrmConversation: { aggregate: jest.fn().mockResolvedValue({ _max: { lastMessageAt: null, lastInboundAt: null, lastOutboundAt: null } }), findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      telegramCrmConversationTagAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (operation: (value: typeof tx) => Promise<unknown>) => operation(tx)) };
    const service = new TelegramCrmInboxCommandService(prisma as never, authorization as never, { emit: jest.fn() } as never);
    expect((await service.promote('user-1', 'peer-2', { stage: 'LEAD' })).contact.id).toBe(available.id);
    expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
  });

  it.each([false, true])('transfers dialog organization during promotion (existing contact: %s)', async (existing) => {
    const lastMessageAt = new Date('2026-08-31T12:00:00.000Z');
    const lastInboundAt = new Date('2026-08-31T11:00:00.000Z');
    const lastOutboundAt = new Date('2026-08-31T13:00:00.000Z');
    const tx = {
      telegramCrmPeer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'peer-1',
          contactId: null,
          username: 'alice',
          firstName: 'Alice',
          lastName: 'Example',
          telegramUserId: '42',
          createdAt: now,
          conversations: [{ mtprotoAccount: { assignedMember: { id: 'account-member', userId: 'account-user' } } }],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ id: contact.id }]),
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue(existing ? contact : null),
        findUniqueOrThrow: jest.fn().mockResolvedValue(contact),
        create: jest.fn().mockResolvedValue(contact),
        update: jest.fn().mockResolvedValue(contact),
      },
      telegramCrmConversation: {
        aggregate: jest.fn().mockResolvedValue({
          _max: { lastMessageAt, lastInboundAt, lastOutboundAt },
        }),
        findFirst: jest.fn().mockResolvedValueOnce({ manualSalesStatus: 'VIP', salesStatusChangedAt: lastOutboundAt }).mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn().mockResolvedValue([{ tagId: 'preferred', assignedByUserId: 'user-1' }]),
        deleteMany: jest.fn(),
      },
        telegramAdvertiserTagAssignment: {
          findMany: jest.fn().mockResolvedValue([]),
          createMany: jest.fn(),
          updateMany: jest.fn(),
        },
    };
    const prisma = {
      $transaction: jest.fn(
        async (operation: (value: typeof tx) => Promise<unknown>) =>
          operation(tx),
      ),
    };
    const events = { emit: jest.fn() };
    const service = new TelegramCrmInboxCommandService(
      prisma as never,
      authorization as never,
      events as never,
    );

    await expect(
      service.promote('user-1', 'peer-1', { stage: 'LEAD' }),
    ).resolves.toMatchObject({
      peerId: 'peer-1',
      linkedConversationCount: 2,
      contact: {
        id: 'contact-1',
        stage: 'QUALIFIED',
      },
    });
    if (existing) {
      expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
      expect(tx.telegramAdvertiser.update).not.toHaveBeenCalled();
    } else {
      const createContactCall = callArgument(tx.telegramAdvertiser.create);
      expect(createContactCall).toMatchObject({
        data: {
          workspaceId: 'workspace-1',
          // The account's responsible member, not whoever opened the chat first.
          ownerMemberId: 'account-member',
          createdByUserId: 'user-1',
          isAutoCreated: true,
          createdAt: now,
          source: 'TELEGRAM_INBOX',
          lastContactAt: lastOutboundAt,
          lastInboundAt,
          lastOutboundAt,
        },
      });
      expect(tx.telegramAdvertiser.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { manualSalesStatus: 'VIP', salesStatusChangedAt: lastOutboundAt },
      }));
    }
    expect(tx.telegramAdvertiserTagAssignment.createMany).toHaveBeenCalledWith({
      data: [{ advertiserId: contact.id, tagId: 'preferred', workspaceId: 'workspace-1', assignedByUserId: 'user-1' }],
      skipDuplicates: true,
    });
    expect(tx.telegramCrmConversationTagAssignment.deleteMany).toHaveBeenCalled();
    expect(tx.telegramCrmPeer.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'peer-1',
        workspaceId: 'workspace-1',
        contactId: null,
      },
      data: { contactId: 'contact-1' },
    });
    expect(tx.telegramCrmConversation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramCrmPeerId: 'peer-1',
        contactId: null,
      },
      data: { contactId: 'contact-1' },
    });
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'contact.updated' }),
    );
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'inbox.updated' }),
    );
  });

  it('returns the linked card again instead of failing or making a second one', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      telegramCrmPeer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'peer-1', contactId: contact.id, username: 'alice', firstName: 'Alice', lastName: null,
          telegramUserId: '42', createdAt: now, conversations: [],
        }),
        updateMany: jest.fn(),
      },
      telegramAdvertiser: { findUniqueOrThrow: jest.fn().mockResolvedValue(contact), create: jest.fn() },
      telegramCrmConversation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = { $transaction: jest.fn((operation: (value: typeof tx) => Promise<unknown>) => operation(tx)) };
    const service = new TelegramCrmInboxCommandService(prisma as never, authorization as never, { emit: jest.fn() } as never);

    await expect(service.promote('user-1', 'peer-1', { stage: 'NEW' })).resolves.toMatchObject({
      contact: { id: contact.id },
      linkedConversationCount: 0,
    });
    expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
    expect(tx.telegramCrmPeer.updateMany).not.toHaveBeenCalled();
  });

  it('archives or restores the exact writable conversation and only emits on change', async () => {
    const conversation = { state: 'ACTIVE', contact: null };
    const tx = {
      telegramCrmConversation: {
        findFirst: jest.fn().mockResolvedValue(conversation),
        updateMany: jest.fn(async ({ data }) => {
          conversation.state = data.state;
          return { count: 1 };
        }),
      },
    };
    const events = { emit: jest.fn() };
    const service = new TelegramCrmInboxCommandService({
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    } as never, authorization as never, events as never);

    await expect(service.setArchived('user-1', 'bot-dialog', true)).resolves.toEqual({ state: 'ARCHIVED' });
    await expect(service.setArchived('user-1', 'bot-dialog', true)).resolves.toEqual({ state: 'ARCHIVED' });
    await expect(service.setArchived('user-1', 'bot-dialog', false)).resolves.toEqual({ state: 'ACTIVE' });
    expect(tx.telegramCrmConversation.updateMany.mock.calls.map(([input]) => input)).toEqual([
      { where: { workspaceId: 'workspace-1', id: 'bot-dialog', state: 'ACTIVE' }, data: { state: 'ARCHIVED' } },
      { where: { workspaceId: 'workspace-1', id: 'bot-dialog', state: 'ARCHIVED' }, data: { state: 'ACTIVE' } },
    ]);
    expect(events.emit).toHaveBeenCalledTimes(2);

    conversation.state = 'IGNORED';
    await expect(service.setArchived('user-1', 'bot-dialog', false)).rejects.toBeInstanceOf(ConflictException);
    tx.telegramCrmConversation.findFirst.mockResolvedValue(null);
    await expect(service.setArchived('user-1', 'foreign', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.telegramCrmConversation.updateMany).toHaveBeenCalledTimes(2);
    expect(events.emit).toHaveBeenCalledTimes(2);
  });

  it.each(['IGNORED', 'ARCHIVED'] as const)(
    'persists %s as a reversible state on every unlinked account Conversation',
    async (state) => {
      const prisma = {
        telegramCrmPeer: {
          findFirst: jest.fn().mockResolvedValue({ id: 'peer-1' }),
        },
        telegramCrmConversation: {
          updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
      };
      const events = { emit: jest.fn() };
      const service = new TelegramCrmInboxCommandService(
        prisma as never,
        authorization as never,
        events as never,
      );

      await expect(
        service.setState('user-1', 'peer-1', { state }),
      ).resolves.toEqual({
        peerId: 'peer-1',
        state,
        changedConversationCount: 2,
      });
      expect(prisma.telegramCrmConversation.updateMany).toHaveBeenCalledWith({
        where: {
          workspaceId: 'workspace-1',
          telegramCrmPeerId: 'peer-1',
          NOT: { state },
        },
        data: { state },
      });
      expect(events.emit).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'inbox.updated' }),
      );
    },
  );
});
