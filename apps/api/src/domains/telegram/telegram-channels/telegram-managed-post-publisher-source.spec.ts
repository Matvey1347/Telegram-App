import { TelegramSourceType } from '@prisma/client';
import { resolveManagedPostPublisherSource } from './telegram-managed-post-publisher-source';

const bot = (sourceId: string, publishingOrder: number) => ({
  sourceId,
  sourceType: TelegramSourceType.BOT,
  publishingOrder,
  permissions: { canPostMessages: true, canDeleteMessages: true },
});

function resolve(refusedSenders?: ReadonlySet<string>) {
  const sources = [bot('reserve', 2), bot('primary', 1)];
  return resolveManagedPostPublisherSource({
    sourceAccess: { sourcesForChannel: jest.fn().mockResolvedValue(sources) },
    channelAccess: { refreshSystemBotPublishingAccess: jest.fn() },
    workspaceId: 'workspace',
    channelId: 'channel',
    channel: {} as never,
    post: {
      id: 'post',
      text: 'Hello',
      status: 'PUBLISHING',
      sourceId: null,
      telegramMessageIds: [],
    },
    sources: sources as never,
    hasInlineButtons: true,
    requireTelegramNativeSchedule: false,
    refusedSenders,
  });
}

describe('resolveManagedPostPublisherSource sender failover', () => {
  it('starts with the primary bot', async () => {
    expect((await resolve()).source).toMatchObject({ sourceId: 'primary' });
  });

  it('moves to the reserve bot once the primary refused', async () => {
    expect((await resolve(new Set(['BOT:primary']))).source).toMatchObject({
      sourceId: 'reserve',
    });
  });

  it('reports no available source when every bot refused', async () => {
    await expect(
      resolve(new Set(['BOT:primary', 'BOT:reserve'])),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
      }),
    });
  });
});
