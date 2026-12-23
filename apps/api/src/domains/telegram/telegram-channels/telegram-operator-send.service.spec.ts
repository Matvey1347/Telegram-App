import { ConflictException, Logger } from '@nestjs/common';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { TelegramOperatorSendService } from './telegram-operator-send.service';

async function run(publishPost: jest.Mock) {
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
  const service = new TelegramOperatorSendService(
    prisma as never,
    {
      requireWorkspaceRole: () => Promise.resolve({ workspaceId: 'workspace' }),
    } as never,
    access as never,
    {} as never,
    { publishPost } as never,
  );
  const outcome = service
    .send(
      'user',
      'channel',
      {
        operationId: 'operation',
        claimOwner: 'owner',
        kind: 'mtproto',
        payload,
      } as never,
      new AbortController().signal,
    )
    .catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return { updateMany, result: await outcome };
}

const notSent = () =>
  Object.assign(new TypeError('fetch failed'), { notSent: true });

describe('operator send transport failures', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('logs the error code, never the message, and does not resend', async () => {
    const publishPost = jest.fn().mockRejectedValue(
      Object.assign(new Error('secret-url private post text'), {
        code: 'ECONNRESET',
      }),
    );
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const { updateMany, result } = await run(publishPost);

    expect(result).toBeInstanceOf(ConflictException);
    // A lost response may mean Telegram has the post: never send it again.
    expect(publishPost).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'UNKNOWN' } }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/post=post .*code=ECONNRESET/),
    );
    expect(warn.mock.calls.join()).not.toMatch(/secret-url|private post text/);
  });

  it('sends again when the connection was never established', async () => {
    const publishPost = jest
      .fn()
      .mockRejectedValueOnce(notSent())
      .mockResolvedValue(['7']);
    const { result } = await run(publishPost);

    expect(result).toEqual(['7']);
    expect(publishPost).toHaveBeenCalledTimes(2);
  });

  it('stops after 5 attempts without calling the outcome unknown', async () => {
    const publishPost = jest.fn().mockRejectedValue(notSent());
    const { updateMany, result } = await run(publishPost);

    expect(result).toBeInstanceOf(ConflictException);
    expect(publishPost).toHaveBeenCalledTimes(5);
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { status: 'BLOCKED', errorCode: 408 },
      }),
    );
  });
});
