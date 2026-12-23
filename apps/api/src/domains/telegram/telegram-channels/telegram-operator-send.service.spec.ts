import { ConflictException, Logger } from '@nestjs/common';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { TelegramOperatorSendService } from './telegram-operator-send.service';

describe('operator send with an uncertain outcome', () => {
  afterEach(() => jest.restoreAllMocks());

  it('logs the error code, never the message', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const updatedAt = new Date();
    const payload = {
      channelId: 'channel',
      html: 'private post text',
      imageUrls: [],
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      telegramManagedPostSendOperation: {
        updateMany,
        findFirst: jest.fn().mockResolvedValue({
          id: 'operation',
          sourceType: 'MTPROTO',
          sourceId: 'account',
          relayPostRevision: updatedAt,
          payloadHash: managedPostSendPayloadHash(payload),
          managedPost: {
            id: 'post',
            workspaceId: 'workspace',
            telegramChannelId: 'channel',
            updatedAt,
            status: 'PUBLISHING',
            deliveryClaimOwner: 'owner',
            deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
            telegramChannel: { isActive: true, telegramChatId: '1' },
            adSalePlacements: [],
            imageUrls: [],
            mediaItems: [],
          },
        }),
      },
      telegramChannelSourceAccess: {
        findFirst: jest.fn().mockResolvedValue({ id: 'source' }),
      },
    };
    const access = {
      connectedAccount: jest
        .fn()
        .mockResolvedValue({ mtprotoPublishingEnabled: true }),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => ({}),
    };
    const failure = Object.assign(new Error('secret-url private post text'), {
      code: 'ECONNRESET',
    });
    const service = new TelegramOperatorSendService(
      prisma as never,
      {
        requireWorkspaceRole: () =>
          Promise.resolve({ workspaceId: 'workspace' }),
      } as never,
      access as never,
      {} as never,
      { publishPost: jest.fn().mockRejectedValue(failure) } as never,
    );

    await expect(
      service.send(
        'user',
        'channel',
        {
          operationId: 'operation',
          claimOwner: 'owner',
          kind: 'mtproto',
          payload,
        } as never,
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'UNKNOWN' } }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/post=post .*code=ECONNRESET/),
    );
    expect(warn.mock.calls.join()).not.toMatch(/secret-url|private post text/);
  });
});
