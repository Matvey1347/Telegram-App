import { ConflictException, Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';

describe('cancelling a native schedule when the sender queue cannot be read', () => {
  afterEach(() => jest.restoreAllMocks());

  it('releases the claim, deletes nothing and logs only the failure class', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const channel = { username: null, telegramChatId: '-1000000000002' };
    const failure = Object.assign(
      new Error('400: CHANNEL_INVALID session=private-session-material'),
      { errorMessage: 'CHANNEL_INVALID' },
    );
    const getScheduledHistory = jest.fn().mockRejectedValue(failure);
    const deleteScheduledPost = jest.fn();
    let owner: string | null = null;
    const updateMany = jest.fn(
      ({
        data,
        where,
      }: {
        data: { deliveryClaimOwner: string | null };
        where: { deliveryClaimOwner?: string | null };
      }) => {
        if ((where.deliveryClaimOwner ?? null) !== owner)
          return Promise.resolve({ count: 0 });
        owner = data.deliveryClaimOwner;
        return Promise.resolve({ count: 1 });
      },
    );
    const publication = new TelegramManagedPostPublicationService(
      {
        telegramManagedPost: {
          updateMany,
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as never,
      { deleteScheduledPost, getScheduledHistory } as never,
      {} as never,
      {} as never,
      {
        connectedAccount: jest.fn().mockResolvedValue({ id: 'sender' }),
        mtprotoChannelReference: () => channel,
        accountCredentials: () => ({}),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const post = {
      id: 'fixture-post',
      scheduledAt: new Date(Date.now() + 3_600_000),
      text: 'Fixture post',
      imageUrls: [],
      mediaItems: null,
      telegramChannelId: 'fixture-channel',
      sourceType: TelegramSourceType.MTPROTO,
      sourceId: 'sender',
      telegramScheduledMessageIds: ['101'],
      telegramChannel: channel,
    };

    await expect(
      publication.cancelScheduledManagedPost('workspace', post as never),
    ).rejects.toBe(failure);

    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(owner).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(logged).toContain('channel=fixture-channel');
    expect(logged).toContain('account=sender');
    expect(logged).toContain('class=RPC_CHANNEL_INVALID');
    expect(logged).not.toMatch(/private-session-material|400:/);

    getScheduledHistory.mockResolvedValueOnce([]);
    await expect(
      publication.cancelScheduledManagedPost('workspace', post as never),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(owner).toBeNull();
  });
});
