import { ConflictException } from '@nestjs/common';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

// The fake store keeps rows so the test can observe the slot after the delete,
// not just the mock calls. Telegram queue reads are the only external seam.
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
  const store: Array<typeof post> = [post];
  const prisma = {
    telegramManagedPost: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          store.find((row) => row.id === where.id) ?? null,
      ),
    },
    $transaction: jest.fn(),
  };
  const tx = {
    telegramManagedPost: {
      delete: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; status: string; telegramRemoteStatus: string };
        }) => {
          const index = store.findIndex(
            (row) =>
              row.id === where.id &&
              row.status === where.status &&
              row.telegramRemoteStatus === where.telegramRemoteStatus,
          );
          if (index < 0) throw new Error('Record to delete does not exist.');
          return store.splice(index, 1)[0];
        },
      ),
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
  const slotHolders = (slotId: string) =>
    store
      .filter((row) => row.publicationSlotId === slotId)
      .map((row) => row.id);
  return { service, prisma, mtproto, publication, slotHolders };
}

describe('deleting a natively scheduled post confirmed missing in Telegram', () => {
  it('deletes the row without cancelling Telegram and leaves its slot free', async () => {
    const { service, mtproto, publication, slotHolders } = setup([]);
    expect(slotHolders('slot-1')).toEqual(['p1']);

    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1'),
    ).resolves.toMatchObject({ id: 'p1' });

    expect(mtproto.getScheduledHistory).toHaveBeenCalled();
    expect(publication.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(slotHolders('slot-1')).toEqual([]);
  });

  it('keeps the post and its slot when Telegram still holds the scheduled message', async () => {
    const { service, prisma, publication, slotHolders } = setup([
      { id: '192', text: '' },
    ]);

    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(publication.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(slotHolders('slot-1')).toEqual(['p1']);
  });
});
