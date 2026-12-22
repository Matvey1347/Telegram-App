import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { resolveManagedPostPublisherSource } from './telegram-managed-post-publisher-source';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';

describe('channel access baseline', () => {
  function setup() {
    const prisma = { telegramChannel: { findFirst: jest.fn() } };
    const botApi = {
      getMe: jest.fn().mockResolvedValue({ id: 42, username: 'bot' }),
      getChatMember: jest.fn(),
    };
    const sourceAccess = {
      upsertAccess: jest.fn().mockResolvedValue(undefined),
      normalizeBotPermissions: jest.fn().mockReturnValue({
        role: 'ADMIN',
        permissions: { canPostMessages: true },
      }),
      publishingCapabilitiesForChannel: jest.fn(),
    };
    const service = new TelegramChannelAccessService(
      prisma as never,
      {} as never,
      {} as never,
      sourceAccess as never,
      {} as never,
      botApi as never,
      { productionToken: 'test-token', token: 'test-token' } as never,
      {
        workspace: jest.fn().mockResolvedValue('workspace-a'),
        normalizeChatId: (value: string) => value.replace(/^-100/, ''),
      } as never,
    );
    return { service, prisma, botApi, sourceAccess };
  }

  it.each([
    'checkProductionSystemBotPublishingAccess',
    'checkProductionBotPublishingAccess',
    'checkInlineButtonPublishingAccess',
  ] as const)(
    'rejects a channel outside the current workspace in %s',
    async (method) => {
      const { service, prisma, botApi, sourceAccess } = setup();
      // The channel exists in workspace-b, but the scoped lookup returns nothing.
      prisma.telegramChannel.findFirst.mockResolvedValue(null);

      await expect(
        service[method]('user-a', 'channel-b'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'channel-b',
            workspaceId: 'workspace-a',
            isActive: true,
          },
        }),
      );
      expect(botApi.getMe).not.toHaveBeenCalled();
      expect(sourceAccess.upsertAccess).not.toHaveBeenCalled();
      expect(
        sourceAccess.publishingCapabilitiesForChannel,
      ).not.toHaveBeenCalled();
    },
  );

  it('does not erase access on a transient Telegram failure', async () => {
    const { service, prisma, botApi, sourceAccess } = setup();
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-a',
      username: 'channel_a',
      telegramChatId: '-100123',
    });
    const error = new TelegramBotApiError(
      'temporarily unavailable',
      'TRANSIENT',
    );
    botApi.getChatMember.mockRejectedValue(error);
    await expect(
      service.checkProductionSystemBotPublishingAccess('user-a', 'channel-a'),
    ).rejects.toBe(error);
    expect(sourceAccess.upsertAccess).not.toHaveBeenCalled();
  });

  it('refreshes system bot access before returning inline capabilities', async () => {
    const { service, prisma, botApi, sourceAccess } = setup();
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-a',
      username: 'channel_a',
      telegramChatId: '-100123',
    });
    const member = { status: 'administrator', can_post_messages: true };
    botApi.getChatMember.mockResolvedValue(member);
    const capabilities = { canPublishInlineButtons: true };
    sourceAccess.publishingCapabilitiesForChannel.mockResolvedValue(
      capabilities,
    );

    await expect(
      service.checkInlineButtonPublishingAccess('user-a', 'channel-a'),
    ).resolves.toBe(capabilities);
    expect(botApi.getChatMember).toHaveBeenCalledWith(
      'test-token',
      '-100123',
      '42',
    );
    expect(sourceAccess.upsertAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-a',
        channelId: 'channel-a',
        rawPermissions: member,
        permissions: { canPostMessages: true },
      }),
    );
    expect(sourceAccess.upsertAccess.mock.invocationCallOrder[0]).toBeLessThan(
      sourceAccess.publishingCapabilitiesForChannel.mock.invocationCallOrder[0],
    );
  });

  it.each(['unavailable', 'missing permission'])(
    'rejects a refresh when the bot is %s without writing access',
    async (reason) => {
      const { service, botApi, sourceAccess } = setup();
      if (reason === 'unavailable') {
        botApi.getChatMember.mockRejectedValue(
          new TelegramBotApiError('chat not found', 'BLOCKED'),
        );
      } else {
        botApi.getChatMember.mockResolvedValue({ status: 'member' });
        sourceAccess.normalizeBotPermissions.mockReturnValue({
          role: 'MEMBER',
          permissions: { canPostMessages: false },
        });
      }
      await expect(
        service.refreshSystemBotPublishingAccess('workspace-a', {
          id: 'channel-a',
          username: 'channel_a',
          telegramChatId: '-100123',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(sourceAccess.upsertAccess).not.toHaveBeenCalled();
    },
  );

  it('claims and sends another due post while a channel access refresh is stalled', async () => {
    const { service, botApi } = setup();
    let release!: (value: object) => void;
    let started!: () => void;
    const accessStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    botApi.getChatMember.mockImplementation(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const channel = {
      id: 'slow',
      username: 'channel',
      telegramChatId: '-100123',
    };
    const bot = {
      sourceId: 'bot',
      sourceType: 'BOT',
      permissions: { canPostMessages: true },
    };
    const sent = jest.fn();
    const publishManagedPost = jest.fn(
      async (workspaceId: string, channelId: string, postId: string) => {
        await resolveManagedPostPublisherSource({
          channelAccess: service,
          sourceAccess: {
            sourcesForChannel: jest.fn().mockResolvedValue([bot]),
          },
          workspaceId,
          channelId,
          channel: { ...channel, id: channelId } as never,
          post: {
            id: postId,
            text: '',
            status: 'SCHEDULED',
            sourceId: null,
            telegramMessageIds: [],
          },
          sources: (channelId === 'slow' ? [] : [bot]) as never,
          hasInlineButtons: true,
          requireTelegramNativeSchedule: false,
        });
        sent(postId);
      },
    );
    const claim = jest.fn().mockResolvedValue({ count: 1 });
    const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      { telegramManagedPost: { updateMany: claim } } as never,
      { publishManagedPost } as never,
      {
        summarise: jest
          .fn()
          .mockResolvedValue({ state: 'READY', retryAt: null }),
      } as never,
      {} as never,
    );
    const first = {
      id: 'post-a',
      workspaceId: 'workspace-a',
      telegramChannelId: 'slow',
    };
    const second = {
      id: 'post-b',
      workspaceId: 'workspace-a',
      telegramChannelId: 'fast',
    };
    await expect(dispatcher.dispatch(first)).resolves.toBe(true);
    await accessStarted;
    await expect(dispatcher.dispatch(second)).resolves.toBe(true);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    const calls = claim.mock.calls as unknown as Array<
      [
        {
          where: { id: string; workspaceId: string };
          data: { status?: string };
        },
      ]
    >;
    expect(
      calls.some(
        ([call]) =>
          call.where.id === 'post-b' &&
          call.where.workspaceId === 'workspace-a' &&
          call.data.status === 'PUBLISHING',
      ),
    ).toBe(true);
    expect(sent).toHaveBeenCalledWith('post-b');
    expect(sent).not.toHaveBeenCalledWith('post-a');
    // End the stalled request so it does not outlive the test.
    release({ status: 'administrator', can_post_messages: true });
  });
});
