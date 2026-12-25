import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TelegramCrmConversationDeletion } from './telegram-crm-conversation-deletion.service';

const rollout = { actions: true };
jest.mock('../../../config/deployment-config', () => ({
  crmChatRollout: () => rollout,
}));

// What is removed, what stays and the race are proven on PostgreSQL in
// telegram-crm-conversation-deletion.postgres.spec.ts; here: who may do it.
const row = (id: string, telegramUserId: string) => ({
  id,
  telegramUserId,
  title: id,
  username: null,
  createdAt: new Date(),
  account: { label: 'Sales' },
});

function setup() {
  const prisma = {
    $transaction: jest.fn(),
    telegramCrmBlockedChat: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramCrmPeer: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const access = { conversation: jest.fn() };
  const authorization = {
    require: jest
      .fn()
      .mockResolvedValue({ workspaceId: 'workspace', memberId: 'member' }),
    requireOwnOrAny: jest.fn().mockResolvedValue({}),
  };
  const events = { emit: jest.fn() };
  const service = new TelegramCrmConversationDeletion(
    prisma as never,
    access as never,
    authorization as never,
    events as never,
  );
  return { service, prisma, access, authorization, events };
}

describe('removing a CRM chat: permissions', () => {
  afterEach(() => {
    rollout.actions = true;
  });

  it('asks for the same right as before: manual messages plus edit of the chat', async () => {
    const { service, access, prisma } = setup();
    access.conversation.mockRejectedValue(new ForbiddenException());

    await expect(
      service.execute('actor', 'chat', { operationId: 'op' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.conversation).toHaveBeenCalledWith('actor', 'chat', true);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is off while chat actions are switched off', async () => {
    rollout.actions = false;
    const { service, access } = setup();

    await expect(
      service.execute('actor', 'chat', { operationId: 'op' }),
    ).rejects.toMatchObject({ message: 'CHAT_ACTIONS_DISABLED' });
    expect(access.conversation).not.toHaveBeenCalled();
  });

  it('an unknown chat stays an error; a chat removed earlier is confirmed again', async () => {
    const { service, access, prisma } = setup();
    access.conversation.mockRejectedValue(new NotFoundException());

    await expect(
      service.execute('actor', 'chat', { operationId: 'op' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.telegramCrmBlockedChat.findFirst.mockResolvedValue({ id: 'block' });
    await expect(
      service.execute('actor', 'chat', { operationId: 'op' }),
    ).resolves.toMatchObject({ status: 'CONFIRMED', conversationId: 'chat' });
    expect(prisma.telegramCrmBlockedChat.findFirst).toHaveBeenLastCalledWith({
      where: { workspaceId: 'workspace', conversationId: 'chat' },
      select: { id: true },
    });
  });

  it('needs the CRM view right for the list and for allowing again', async () => {
    const { service, authorization, prisma } = setup();
    authorization.require.mockImplementation((_user: string, key: string) =>
      key === 'adSales.crm.view'
        ? Promise.reject(new ForbiddenException())
        : Promise.resolve({ workspaceId: 'workspace', memberId: 'member' }),
    );

    await expect(service.blocked('actor')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.allow('actor', 'block')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.telegramCrmBlockedChat.findMany).not.toHaveBeenCalled();
    expect(prisma.telegramCrmBlockedChat.updateMany).not.toHaveBeenCalled();
  });

  it('judges a chat by the current owner of its client', async () => {
    const { service, authorization, prisma } = setup();
    prisma.telegramCrmBlockedChat.findMany.mockResolvedValue([
      row('mine', '1'),
      row('theirs', '2'),
    ]);
    prisma.telegramCrmPeer.findMany.mockResolvedValue([
      { telegramUserId: '1', contact: { ownerMemberId: 'member' } },
      { telegramUserId: '2', contact: { ownerMemberId: 'other-member' } },
    ]);
    authorization.requireOwnOrAny.mockImplementation(
      (_user: string, owner: { assignedMemberId: string | null }) =>
        owner.assignedMemberId === 'member'
          ? Promise.resolve({})
          : Promise.reject(new ForbiddenException()),
    );

    await expect(service.blocked('actor')).resolves.toEqual([
      expect.objectContaining({ id: 'mine' }),
    ]);
    // The list is not cut off silently.
    expect(prisma.telegramCrmBlockedChat.findMany).toHaveBeenCalledWith(
      expect.not.objectContaining({ take: expect.anything() as unknown }),
    );

    prisma.telegramCrmBlockedChat.findFirst.mockResolvedValue(
      row('theirs', '2'),
    );
    await expect(service.allow('actor', 'theirs')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.telegramCrmBlockedChat.updateMany).not.toHaveBeenCalled();

    prisma.telegramCrmBlockedChat.findFirst.mockResolvedValue(row('mine', '1'));
    await expect(service.allow('actor', 'mine')).resolves.toEqual({
      id: 'mine',
    });
    expect(authorization.requireOwnOrAny).toHaveBeenCalledWith(
      'actor',
      { assignedMemberId: 'member' },
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    expect(authorization.requireOwnOrAny).toHaveBeenCalledWith(
      'actor',
      { assignedMemberId: 'member' },
      'adSales.crm.editOwn',
      'adSales.crm.editAny',
    );
  });
});
