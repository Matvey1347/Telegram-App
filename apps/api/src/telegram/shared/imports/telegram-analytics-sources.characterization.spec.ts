import {
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';
import { TelegramSourceAccessService } from './telegram-source-access.service';

describe('analytics sources read model', () => {
  it('scopes reads to the workspace and attributes the latest analytics to visible sources', async () => {
    const syncedAt = new Date('2026-12-20T12:00:00Z');
    const row = (
      sourceId: string,
      status: TelegramDataSourceStatus,
      date: Date,
    ) => ({
      sourceId,
      sourceType: TelegramSourceType.BOT,
      sourceDisplayName: sourceId,
      dataType: TelegramChannelDataType.POSTS,
      status,
      syncedAt: date,
      errorMessage: null,
    });
    const prisma = {
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'channel', currentSubscribersCount: 20 }),
      },
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([
          {
            sourceId: 'bot',
            sourceType: TelegramSourceType.BOT,
            role: 'ADMIN',
            canPostMessages: true,
            canEditMessages: false,
            canDeleteMessages: false,
            canInviteUsers: false,
            canManageInviteLinks: false,
            canViewStats: false,
          },
        ]),
      },
      telegramBotIntegration: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'bot', label: 'Bot', runtimeInstances: [] },
          ]),
      },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramChannelDataSource: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            row('bot', TelegramDataSourceStatus.SUCCESS, syncedAt),
            row('missing', TelegramDataSourceStatus.FAILED, syncedAt),
            row(
              'bot',
              TelegramDataSourceStatus.SUCCESS,
              new Date('2026-12-19T12:00:00Z'),
            ),
          ]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);
    const result = await service.analyticsSources('workspace', 'channel');

    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'channel', workspaceId: 'workspace' },
      }),
    );
    expect(prisma.telegramChannelSourceAccess.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace', channelId: 'channel' },
      }),
    );
    expect(prisma.telegramChannelDataSource.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace', channelId: 'channel' },
      }),
    );
    expect(prisma.telegramBotIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'workspace' }) as unknown,
      }),
    );
    expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'workspace' }) as unknown,
      }),
    );
    expect(result.sources).toEqual([
      expect.objectContaining({
        sourceId: 'bot',
        usedFor: [TelegramChannelDataType.POSTS],
      }),
    ]);
    expect(result.dataAttribution).toContainEqual(
      expect.objectContaining({
        dataType: TelegramChannelDataType.POSTS,
        status: TelegramDataSourceStatus.SUCCESS,
        sources: [
          {
            sourceId: 'bot',
            sourceType: TelegramSourceType.BOT,
            displayName: 'bot',
          },
        ],
        syncedAt,
      }),
    );
  });

  it('reports failed stats of a small channel as skipped with the reason', async () => {
    const prisma = {
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'channel', currentSubscribersCount: 20 }),
      },
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramChannelDataSource: {
        findMany: jest.fn().mockResolvedValue([
          {
            sourceId: 'bot',
            sourceType: TelegramSourceType.BOT,
            dataType: TelegramChannelDataType.STATS,
            status: TelegramDataSourceStatus.FAILED,
            syncedAt: new Date('2026-12-20T12:00:00Z'),
            errorMessage: 'raw',
          },
        ]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);
    const result = await service.analyticsSources('workspace', 'channel');

    expect(result.dataAttribution).toContainEqual(
      expect.objectContaining({
        dataType: TelegramChannelDataType.STATS,
        status: TelegramDataSourceStatus.SKIPPED,
        errorMessage: expect.stringContaining(
          'Current subscribers: 20.',
        ) as unknown,
      }),
    );
  });
});
