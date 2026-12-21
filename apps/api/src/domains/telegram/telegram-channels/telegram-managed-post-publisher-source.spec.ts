import { TelegramSourceType } from '@prisma/client';
import { resolveManagedPostPublisherSource } from './telegram-managed-post-publisher-source';

const bot = (sourceId: string, publishingOrder: number) => ({
  sourceId,
  sourceType: TelegramSourceType.BOT,
  publishingOrder,
  permissions: { canPostMessages: true, canDeleteMessages: true },
});

function resolve(refusedSenders?: ReadonlySet<string>, converted = false) {
  const sources = [
    { ...bot('user-account', 0), sourceType: TelegramSourceType.MTPROTO },
    bot('reserve', 2),
    bot('primary', 1),
  ];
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
      sourceId: converted ? 'reserve' : null,
      sourceType: converted ? 'BOT' : null,
      scheduleMode: converted ? 'LOCAL' : null,
      telegramMessageIds: [],
    },
    sources: sources as never,
    hasInlineButtons: !converted,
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

  it('keeps a converted buttonless post on Bot API, including after sender refusal', async () => {
    expect((await resolve(undefined, true)).source).toMatchObject({
      sourceType: 'BOT',
      sourceId: 'reserve',
    });
    expect(
      (await resolve(new Set(['BOT:reserve']), true)).source,
    ).toMatchObject({
      sourceType: 'BOT',
      sourceId: 'primary',
    });
    await expect(
      resolve(new Set(['BOT:primary', 'BOT:reserve']), true),
    ).rejects.toHaveProperty(
      'response.code',
      'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
    );
  });

  it('reports no available source when every bot refused', async () => {
    await expect(
      resolve(new Set(['BOT:primary', 'BOT:reserve'])),
    ).rejects.toHaveProperty(
      'response.code',
      'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
    );
  });
});
