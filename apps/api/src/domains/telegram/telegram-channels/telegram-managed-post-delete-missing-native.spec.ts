import { ConflictException } from '@nestjs/common';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

// Seam: Telegram sender queue + history (verifyMissingNativeDraft) and the
// local transaction. Cancellation must not run for a confirmed-missing schedule.
function setup(queueMessages: unknown[] = []) {
  const post = {
    id: 'p1',
    workspaceId: 'ws-1',
    telegramChannelId: 'c1',
    origin: 'SYSTEM',
    status: 'SCHEDULED',
    scheduleMode: 'TELEGRAM_NATIVE',
    telegramRemoteStatus: 'MISSING',
    telegramIdVerificationStatus: 'MISSING',
    sourceType: 'MTPROTO',
    sourceId: 'sender',
    scheduledAt: new Date('2026-12-30T10:00:00Z'),
    telegramScheduledMessageIds: ['192'],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    deliveryClaimOwner: null,
    deliveryAttemptCount: 0,
    scheduleTargetAt: null,
    publishedAt: null,
    publicationSlotId: 'slot-1',
    groupId: null,
    text: 'Announcement for next week',
    imageUrls: [],
    mediaItems: [],
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    telegramChannel: { telegramChatId: '42', username: null },
  };
  const prisma = {
    telegramManagedPost: {
      findFirst: jest.fn().mockResolvedValue(post),
    },
    $transaction: jest.fn(),
  };
  const tx = {
    telegramManagedPost: {
      delete: jest.fn().mockResolvedValue({ id: 'p1' }),
    },
  };
  prisma.$transaction.mockImplementation(async (run) => run(tx));
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue(queueMessages),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      recentPublishedComplete: true,
      recentPublished: [],
    }),
  };
  const access = {
    connectedAccount: jest.fn().mockResolvedValue({}),
    accountCredentials: jest.fn().mockReturnValue({}),
    mtprotoChannelReference: jest
      .fn()
      .mockReturnValue({ telegramChatId: '42', username: null }),
  };
  const publication = {
    cancelScheduledManagedPost: jest.fn().mockResolvedValue('claim-1'),
  };
  const service = new TelegramManagedPostMoveService(
    prisma as never,
    mtproto as never,
    { workspace: jest.fn().mockResolvedValue('ws-1') } as never,
    access as never,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    publication as never,
    {} as never,
  );
  return { service, prisma, tx, mtproto, publication };
}

describe('deleting a natively scheduled post confirmed missing in Telegram', () => {
  it('deletes the row without cancelling Telegram and frees its slot', async () => {
    const { service, tx, publication, mtproto } = setup([]);

    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1'),
    ).resolves.toEqual({ id: 'p1' });

    expect(mtproto.getScheduledHistory).toHaveBeenCalled();
    expect(publication.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(tx.telegramManagedPost.delete).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        workspaceId: 'ws-1',
        telegramChannelId: 'c1',
        status: 'SCHEDULED',
      }),
    });
  });

  it('keeps the post when Telegram still holds the scheduled message', async () => {
    const { service, prisma, publication } = setup([{ id: '192', text: '' }]);

    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(publication.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
