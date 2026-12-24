import { nexeloqIconHtml } from '@telegram-system/shared';
import { TelegramBotApiError } from '../../../telegram/shared/bot/telegram-bot-api.client';
import {
  PUBLICATION_CHECK_RETRY_MS,
  TelegramChannelPublicationCheckDueService,
} from './telegram-channel-publication-check-due.service';

const now = new Date('2026-11-24T08:00:00Z');
const workspace = (id = 'ws', publicationCheckSentKeys: string[] = []) => ({
  id,
  timezone: 'Europe/Warsaw',
  publicationCheckDestination: 'TELEGRAM_GROUP' as
    | 'TELEGRAM_GROUP'
    | 'TELEGRAM_PRIVATE',
  publicationCheckDueAt: now,
  publicationCheckSentKeys,
  publicationNotificationExcludedChannelIds: ['excluded'],
});
type DueUpdate = {
  where: { id: string };
  data: { publicationCheckDueAt: Date };
};
const count = (telegramChannelId: string, status: string, total: number) => ({
  telegramChannelId,
  status,
  _count: { _all: total },
});

function setup(counts: ReturnType<typeof count>[], channelTotal = 3) {
  const prisma = {
    $executeRaw: jest.fn<
      Promise<number>,
      [TemplateStringsArray, ...string[]]
    >(),
    workspace: {
      findMany: jest
        .fn<Promise<ReturnType<typeof workspace>[]>, [{ where: unknown }]>()
        .mockResolvedValue([workspace()]),
      findFirst: jest
        .fn<Promise<null>, [{ where: unknown }]>()
        .mockResolvedValue(null),
      updateMany: jest
        .fn<Promise<{ count: number }>, [DueUpdate]>()
        .mockResolvedValue({ count: 1 }),
    },
    workspaceMember: {
      findFirst: jest.fn().mockResolvedValue({ id: 'owner' }),
    },
    telegramChannel: {
      findMany: jest
        .fn<Promise<unknown[]>, [{ where: unknown }]>()
        .mockResolvedValue(
          Array.from({ length: channelTotal }, (_, index) => ({
            id: `c${index}`,
            title: `Channel ${index}`,
            presentationIcon:
              index === 0
                ? {
                    id: 'icon',
                    type: 'emoji',
                    emoji: '![📢](tg://emoji?id=42)',
                  }
                : null,
          })),
        ),
    },
    telegramManagedPost: {
      groupBy: jest
        .fn<Promise<typeof counts>, [{ where: unknown }]>()
        .mockResolvedValue(counts),
    },
  };
  const delivery = {
    deliver: jest
      .fn<Promise<boolean>, [{ telegramHtml: string; destination: string }]>()
      .mockResolvedValue(true),
  };
  const service = new TelegramChannelPublicationCheckDueService(
    prisma as never,
    delivery as never,
  );
  const messages = () =>
    delivery.deliver.mock.calls.map(([message]) => message.telegramHtml);
  return { service, prisma, delivery, messages };
}

describe('daily publication check', () => {
  it('reports the previous local day with one grouped read when everything was published', async () => {
    const { service, prisma, delivery, messages } = setup([
      count('c0', 'PUBLISHED', 2),
      count('c1', 'PUBLISHED', 1),
    ]);
    expect(await service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 1,
      rejected: 0,
    });
    expect(prisma.telegramManagedPost.groupBy).toHaveBeenCalledTimes(1);
    const day = {
      gte: new Date('2026-11-22T23:00:00Z'),
      lt: new Date('2026-11-23T23:00:00Z'),
    };
    expect(prisma.telegramManagedPost.groupBy.mock.calls[0][0].where).toEqual({
      workspaceId: 'ws',
      telegramChannelId: { in: ['c0', 'c1', 'c2'] },
      OR: [
        { status: 'PUBLISHED', publishedAt: day },
        {
          status: { in: ['SCHEDULED', 'PUBLISHING', 'FAILED'] },
          scheduledAt: day,
        },
      ],
    });
    expect(messages()).toEqual([
      [
        `${nexeloqIconHtml('days')} <b>Сверка публикаций · 23.11.2026</b>`,
        '',
        `${nexeloqIconHtml('ok')} <b>Всё вышло · 2 из 2 каналов</b>`,
        '<blockquote expandable><tg-emoji emoji-id="42">📢</tg-emoji> Channel 0 · вышло 2 из 2',
        'Channel 1 · вышло 1 из 1</blockquote>',
      ].join('\n'),
    ]);
    expect(delivery.deliver.mock.calls[0][0].destination).toBe(
      'TELEGRAM_GROUP',
    );
    expect(prisma.workspace.updateMany).toHaveBeenCalledWith({
      where: { id: 'ws', publicationCheckDueAt: now },
      data: { publicationCheckDueAt: new Date('2026-11-25T08:00:00Z') },
    });
  });

  it('puts channels with unpublished posts first, in a separate red group', async () => {
    const { service, messages } = setup([
      count('c0', 'PUBLISHED', 4),
      count('c1', 'PUBLISHED', 3),
      count('c1', 'SCHEDULED', 1),
      count('c1', 'FAILED', 1),
      count('c2', 'PUBLISHING', 2),
    ]);
    await service.processDueActions(now);
    expect(messages()[0].split('\n').slice(1)).toEqual([
      '',
      `${nexeloqIconHtml('alert')} <b>Вышло не всё · 2</b>`,
      '<b>Channel 1</b> · вышло 3 из 5',
      '<b>Channel 2</b> · вышло 0 из 2',
      '',
      `${nexeloqIconHtml('ok')} <b>Всё вышло · 1 из 3 каналов</b>`,
      '<blockquote expandable><tg-emoji emoji-id="42">📢</tg-emoji> Channel 0 · вышло 4 из 4</blockquote>',
    ]);
  });

  it('sends nothing when no posts were planned and still moves to the next day', async () => {
    const { service, prisma, delivery } = setup([]);
    expect(await service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 0,
      rejected: 0,
    });
    expect(delivery.deliver).not.toHaveBeenCalled();
    expect(prisma.workspace.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { publicationCheckDueAt: new Date('2026-11-25T08:00:00Z') },
      }),
    );
  });

  it('retries a Telegram failure in an hour without blocking other workspaces', async () => {
    const { service, prisma, delivery } = setup([count('c0', 'SCHEDULED', 1)]);
    prisma.workspace.findMany.mockResolvedValue([
      workspace('failing'),
      workspace('healthy'),
    ]);
    delivery.deliver
      .mockRejectedValueOnce(new Error('Telegram 502'))
      .mockResolvedValue(true);
    await expect(service.processDueActions(now)).rejects.toThrow(
      'Telegram 502',
    );
    expect(
      prisma.workspace.updateMany.mock.calls.map(([call]) => [
        call.where.id,
        call.data.publicationCheckDueAt,
      ]),
    ).toEqual([
      ['failing', new Date(now.getTime() + PUBLICATION_CHECK_RETRY_MS)],
      ['healthy', new Date('2026-11-25T08:00:00Z')],
    ]);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('waits for the next day when Telegram refuses the group or nothing can be delivered', async () => {
    const { service, prisma, delivery } = setup([count('c0', 'SCHEDULED', 1)]);
    const nextMorning = new Date('2026-11-25T08:00:00Z');
    delivery.deliver.mockRejectedValueOnce(
      new TelegramBotApiError('Forbidden: bot was kicked', 'BLOCKED', {
        explicitRejected: true,
        errorCode: 403,
      }),
    );
    expect(await service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 0,
      rejected: 1,
    });
    // The group was unlinked or the owner may not receive it: no receipt.
    delivery.deliver.mockResolvedValueOnce(false);
    expect(await service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 0,
      rejected: 0,
    });
    expect(
      prisma.workspace.updateMany.mock.calls.map(
        ([call]) => call.data.publicationCheckDueAt,
      ),
    ).toEqual([nextMorning, nextMorning]);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.telegramChannel.findMany.mock.calls[0][0].where).toEqual({
      workspaceId: 'ws',
      isActive: true,
      archivedAt: null,
      id: { notIn: ['excluded'] },
    });
  });

  it('sends the report to the personal chat when that route is selected', async () => {
    const { service, prisma, delivery } = setup([count('c0', 'PUBLISHED', 1)]);
    prisma.workspace.findMany.mockResolvedValue([
      { ...workspace(), publicationCheckDestination: 'TELEGRAM_PRIVATE' },
    ]);
    await service.processDueActions(now);
    expect(delivery.deliver.mock.calls[0][0].destination).toBe(
      'TELEGRAM_PRIVATE',
    );
  });

  it('splits 100 channels into Telegram-sized batches and does not resend a confirmed batch', async () => {
    const counts = Array.from({ length: 100 }, (_, index) =>
      count(`c${index}`, 'PUBLISHED', 1),
    );
    const first = setup(counts, 100);
    expect(await first.service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 4,
      rejected: 0,
    });
    expect(first.prisma.telegramManagedPost.groupBy).toHaveBeenCalledTimes(1);
    expect(first.messages().every((html) => html.length < 4096)).toBe(true);
    const receipt = first.prisma.$executeRaw.mock.calls[0][1];
    expect(receipt).toMatch(/^2026-11-23:/);

    const retry = setup(counts, 100);
    retry.prisma.workspace.findMany.mockResolvedValue([
      workspace('ws', [receipt]),
    ]);
    expect(await retry.service.processDueActions(now)).toEqual({
      processed: 1,
      sent: 3,
      rejected: 0,
    });
    expect(retry.messages()[0]).toBe(first.messages()[1]);
  });

  it('reconciles a channel that still carries the retired test flag like any other', async () => {
    const { service, prisma, messages } = setup([count('c0', 'PUBLISHED', 2)]);
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'c0',
        title: 'Old flagged',
        presentationIcon: null,
        isTest: true,
      },
    ]);
    await service.processDueActions(now);
    expect(messages().join('\n')).toContain('Old flagged');
    expect(
      prisma.telegramManagedPost.groupBy.mock.calls[0][0].where,
    ).toMatchObject({
      telegramChannelId: { in: ['c0'] },
    });
  });

  it('does not query posts when no linked workspace is due', async () => {
    const { service, prisma } = setup([]);
    prisma.workspace.findMany.mockResolvedValue([]);
    expect(await service.processDueActions(now)).toEqual({
      processed: 0,
      sent: 0,
      rejected: 0,
    });
    const routed = {
      OR: [
        {
          publicationCheckDestination: 'TELEGRAM_GROUP',
          telegramNotificationChatId: { not: null },
        },
        {
          publicationCheckDestination: 'TELEGRAM_PRIVATE',
          telegramNotificationUserChatId: { not: null },
        },
      ],
    };
    expect(prisma.workspace.findMany.mock.calls[0][0].where).toEqual({
      ...routed,
      publicationCheckDueAt: { lte: now },
    });
    // The wake time uses the same filter, or a stale due instant would loop.
    await service.nextDueAt();
    expect(prisma.workspace.findFirst.mock.calls[0][0].where).toEqual({
      ...routed,
      publicationCheckDueAt: { not: null },
    });

    expect(prisma.telegramManagedPost.groupBy).not.toHaveBeenCalled();
  });
});
