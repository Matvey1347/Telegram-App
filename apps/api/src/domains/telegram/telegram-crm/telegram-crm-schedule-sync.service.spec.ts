import { HttpException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import type { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import type { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import type { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import { TelegramCrmScheduleSyncService } from './telegram-crm-schedule-sync.service';

function conversation(index: number, ids: number[] = [], accessHash: string | null = 'hash') {
  return {
    id: `chat-${index}`,
    contactId: `contact-${index}`,
    contact: { ownerMemberId: 'owner' },
    peer: { telegramUserId: String(index), username: null },
    telegramAccessHash: accessHash,
    scheduledTelegramMessageIds: ids,
    scheduledTelegramRevision: 5,
  };
}

function setup(rows: ReturnType<typeof conversation>[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const emit = jest.fn();
  const invalidateContactReadCache = jest.fn();
  const resolvePrivatePeer = jest.fn().mockResolvedValue({ telegramUserId: '1', telegramAccessHash: 'resolved' });
  const getScheduledMessageIds = jest.fn().mockResolvedValue([]);
  const handle = { resolvePrivatePeer, getScheduledMessageIds };
  const require = jest.fn().mockResolvedValue({ workspaceId: 'workspace' });
  const withAccountHandle = jest.fn((_workspace, _account, _purpose, operation: (value: typeof handle) => unknown) =>
    Promise.resolve(operation(handle)));
  const service = new TelegramCrmScheduleSyncService(
    { telegramCrmConversation: { findMany, updateMany } } as unknown as PrismaService,
    { require } as unknown as WorkspaceAuthorizationService,
    { withAccountHandle } as unknown as TelegramCrmRuntimeManager,
    { invalidateContactReadCache } as unknown as TelegramCrmMessageBatchWriter,
    { emit } as unknown as TelegramCrmEventHub,
  );
  return { service, findMany, updateMany, emit, invalidateContactReadCache, resolvePrivatePeer, getScheduledMessageIds };
}

describe('TelegramCrmScheduleSyncService', () => {
  it('reconciles a workspace page, including peers without an access hash and chats whose queue became empty', async () => {
    const scope = { workspaceId: 'workspace', mtprotoAccountId: 'account' };
    const rows = [conversation(1, [], null), conversation(2, [72]),
      ...Array.from({ length: 11 }, (_, index) => conversation(index + 3))];
    const f = setup(rows);
    f.getScheduledMessageIds.mockResolvedValueOnce([71, 71]);

    await expect(f.service.sync('operator', 'account', 'previous')).resolves.toEqual({
      nextCursor: 'chat-12', checked: 12, failed: 0, scheduledDialogs: 1, updatedDialogs: 2,
    });
    expect(f.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { ...scope, id: { gt: 'previous' } }, take: 13,
    }));
    expect(f.resolvePrivatePeer).toHaveBeenCalledWith(rows[0].peer);
    expect(f.getScheduledMessageIds).toHaveBeenCalledWith({ telegramUserId: '1', telegramAccessHash: 'resolved' });
    expect(f.getScheduledMessageIds).toHaveBeenCalledTimes(12);
    expect(f.updateMany).toHaveBeenCalledTimes(2);
    expect(f.updateMany).toHaveBeenNthCalledWith(1, {
      where: { ...scope, id: 'chat-1', scheduledTelegramRevision: 5 },
      data: { scheduledTelegramMessageIds: [71], scheduledTelegramRevision: { increment: 1 } },
    });
    expect(f.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: { scheduledTelegramMessageIds: [], scheduledTelegramRevision: { increment: 1 } },
    }));
    expect(f.emit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'contact.updated', contactId: 'contact-1', salesScheduleChanged: true,
    }));
  });

  it('continues past an inaccessible peer and preserves a newer live update', async () => {
    const f = setup([conversation(1, [12]), conversation(2), conversation(3, [51, 52])]);
    f.getScheduledMessageIds.mockRejectedValueOnce(new Error('PEER_ID_INVALID'))
      .mockResolvedValueOnce([22]).mockResolvedValueOnce([52, 51]);
    f.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(f.service.sync('operator', 'account')).resolves.toEqual({
      nextCursor: null, checked: 3, failed: 1, scheduledDialogs: 2, updatedDialogs: 0,
    });
    expect(f.updateMany).toHaveBeenCalledTimes(1);
    expect(f.emit).not.toHaveBeenCalled();
  });

  it('stops on Telegram flood limits and publishes changes already applied', async () => {
    const f = setup([conversation(1), conversation(2), conversation(3)]);
    f.getScheduledMessageIds.mockResolvedValueOnce([31]).mockRejectedValueOnce(new Error('FLOOD_WAIT_30'));

    await expect(f.service.sync('operator', 'account')).rejects.toMatchObject<Partial<HttpException>>({
      message: 'CRM_SCHEDULE_SYNC_RATE_LIMITED',
    });
    expect(f.getScheduledMessageIds).toHaveBeenCalledTimes(2);
    expect(f.invalidateContactReadCache).toHaveBeenCalledWith('workspace');
    expect(f.emit).toHaveBeenCalledTimes(1);
  });
});
