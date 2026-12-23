import { ConflictException, Logger } from '@nestjs/common';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { managedPostSendPayloadHash } from './telegram-managed-post-send-journal.service';
import { TelegramOperatorSendService } from './telegram-operator-send.service';

async function run(publishPost: jest.Mock, botApi?: object) {
  const updatedAt = new Date();
  const kind = botApi ? 'sendMessage' : 'mtproto';
  const payload = botApi
    ? { method: kind, body: { chat_id: '1', text: 'private post text' } }
    : { channelId: 'channel', html: 'private post text', imageUrls: [] };
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    telegramManagedPostSendOperation: {
      updateMany,
      findFirst: jest.fn().mockResolvedValue({
        id: 'operation',
        sourceType: botApi ? 'BOT' : 'MTPROTO',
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
    botChatId: () => '1',
    botTokenForSource: () => Promise.resolve('token'),
    accountCredentials: () => ({}),
    mtprotoChannelReference: () => ({}),
  };
  const service = new TelegramOperatorSendService(
    prisma as never,
    {
      requireWorkspaceRole: () => Promise.resolve({ workspaceId: 'workspace' }),
    } as never,
    access as never,
    (botApi ?? {}) as never,
    { publishPost } as never,
  );
  const outcome = service
    .send(
      'user',
      'channel',
      {
        operationId: 'operation',
        claimOwner: 'owner',
        kind,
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

  const fetchFailed = () => new TypeError('fetch failed');
  const member = () =>
    Promise.resolve({ status: 'creator', can_post_messages: true });

  it('repeats the Bot API checks that could not connect, then sends', async () => {
    const getMe = jest
      .fn()
      .mockRejectedValueOnce(fetchFailed())
      .mockResolvedValue({ id: 1 });
    const call = jest.fn().mockResolvedValue({ message_id: 7 });
    const { result } = await run(jest.fn(), {
      getMe,
      getChatMember: member,
      call,
    });

    expect(result).toEqual({ message_id: 7 });
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('never leaves unreachable Bot API checks to become unknown', async () => {
    const getChatMember = jest.fn().mockRejectedValue(fetchFailed());
    const call = jest.fn();
    const { updateMany, result } = await run(jest.fn(), {
      getMe: () => Promise.resolve({ id: 1 }),
      getChatMember,
      call,
    });

    expect(result).toBeInstanceOf(ConflictException);
    expect(getChatMember).toHaveBeenCalledTimes(5);
    expect(call).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'operation', status: 'STARTED', relayStartedAt: null },
      data: { status: 'BLOCKED', errorCode: 408 },
    });
  });

  describe('through the real Bot API client', () => {
    const originalTransport = process.env.TELEGRAM_TRANSPORT_ENABLED;
    beforeEach(() => {
      process.env.TELEGRAM_TRANSPORT_ENABLED = 'true';
    });
    afterEach(() => {
      process.env.TELEGRAM_TRANSPORT_ENABLED = originalTransport;
    });

    const failed = (code: string, syscall: string) =>
      Object.assign(new TypeError('fetch failed'), {
        cause: { code, syscall },
      });

    function telegram(failure: Error) {
      let sends = 0;
      const answer = (result: object) =>
        new Response(JSON.stringify({ ok: true, result }));
      jest.spyOn(global, 'fetch').mockImplementation((url) => {
        const address = url instanceof Request ? url.url : url.toString();
        if (address.includes('getMe'))
          return Promise.resolve(answer({ id: 1 }));
        if (address.includes('getChatMember'))
          return Promise.resolve(answer({ status: 'creator' }));
        sends += 1;
        return sends === 1
          ? Promise.reject(failure)
          : Promise.resolve(answer({ message_id: 7 }));
      });
      return () => sends;
    }

    it('sends again after a refused connection', async () => {
      const sends = telegram(failed('ECONNREFUSED', 'connect'));
      const { result } = await run(jest.fn(), new TelegramBotApiClient());

      expect(result).toEqual({ message_id: 7 });
      expect(sends()).toBe(2);
    });

    it('does not resend after a reset connection', async () => {
      const sends = telegram(failed('ECONNRESET', 'read'));
      const { result, updateMany } = await run(
        jest.fn(),
        new TelegramBotApiClient(),
      );

      expect(result).toBeInstanceOf(ConflictException);
      expect(sends()).toBe(1);
      expect(updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { status: 'UNKNOWN' } }),
      );
    });
  });
});
