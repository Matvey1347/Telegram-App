import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TelegramCrmConversationDeletion } from './telegram-crm-conversation-deletion.service';

const rollout = { actions: true };
jest.mock('../../../config/deployment-config', () => ({
  crmChatRollout: () => rollout,
}));

// What is removed, what stays and the race are proven on PostgreSQL in
// telegram-crm-conversation-deletion.postgres.spec.ts; here: who may do it.
function setup() {
  const prisma = {
    $transaction: jest.fn(),
    telegramCrmBlockedChat: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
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

  it('shows a member without "edit any" only the chats of their own clients', async () => {
    const { service, authorization, prisma } = setup();
    authorization.requireOwnOrAny.mockRejectedValue(new ForbiddenException());

    await service.blocked('actor');

    expect(prisma.telegramCrmBlockedChat.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace',
          allowedAt: null,
          ownerMemberId: 'member',
        },
      }),
    );
  });

  it('allows a chat again only with the right to edit that client', async () => {
    const { service, authorization, prisma } = setup();
    prisma.telegramCrmBlockedChat.findFirst.mockResolvedValue({
      id: 'block',
      ownerMemberId: 'other-member',
    });
    authorization.requireOwnOrAny.mockRejectedValue(new ForbiddenException());

    await expect(service.allow('actor', 'block')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(authorization.requireOwnOrAny).toHaveBeenCalledWith(
      'actor',
      { assignedMemberId: 'other-member' },
      'adSales.crm.editOwn',
      'adSales.crm.editAny',
    );
    expect(prisma.telegramCrmBlockedChat.updateMany).not.toHaveBeenCalled();

    authorization.requireOwnOrAny.mockResolvedValue({});
    await expect(service.allow('actor', 'block')).resolves.toEqual({
      id: 'block',
    });
    expect(prisma.telegramCrmBlockedChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'block', allowedAt: null },
      data: { allowedAt: expect.any(Date) },
    });
  });
});
