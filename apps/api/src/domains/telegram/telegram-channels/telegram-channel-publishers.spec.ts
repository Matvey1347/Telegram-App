/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument --  in-memory Prisma double */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { selectManagedPostPublishingSource } from './managed-post-publishing-source';
import { TelegramChannelPublishersController } from './telegram-channel-publishers.controller';
import { TelegramChannelPublishersService } from './telegram-channel-publishers.service';

type Row = Record<string, any>;

const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, value]) =>
    value && typeof value === 'object' && 'not' in value
      ? row[key] !== value.not
      : row[key] === value,
  );

function setup() {
  const access = (sourceId: string, sourceType: TelegramSourceType) => ({
    workspaceId: 'ws',
    channelId: 'channel',
    sourceId,
    sourceType,
    role: 'ADMIN',
    publishingOrder: null as number | null,
    canPostMessages: true,
  });
  const rows = [
    access('bot-a', TelegramSourceType.BOT),
    access('bot-b', TelegramSourceType.BOT),
    access('bot-c', TelegramSourceType.BOT),
    access('account', TelegramSourceType.MTPROTO),
  ];
  const updated: string[] = [];
  const prisma: any = {
    telegramChannel: {
      findFirst: async ({ where }: Row) =>
        where.id === 'channel' && where.workspaceId === 'ws'
          ? { id: 'channel' }
          : null,
    },
    telegramChannelSourceAccess: {
      findMany: async ({ where }: Row) =>
        rows.filter((row) => matches(row, where)),
      updateMany: async ({ where, data }: Row) => {
        const found = rows.filter((row) => matches(row, where));
        updated.push(...found.map((row) => row.sourceId));
        found.forEach((row) => Object.assign(row, data));
        return { count: found.length };
      },
    },
    telegramBotIntegration: {
      findMany: async () =>
        ['bot-a', 'bot-b', 'bot-c'].map((id) => ({
          id,
          name: id,
          runtimeInstances: [],
        })),
    },
    telegramUserAccountIntegration: { findMany: async () => [] },
  };
  prisma.$transaction = async (run: (tx: unknown) => unknown) => {
    const before = rows.map((row) => ({ ...row }));
    try {
      return await run(prisma);
    } catch (error) {
      rows.forEach((row, index) => Object.assign(row, before[index]));
      throw error;
    }
  };
  const sources = new TelegramSourceAccessService(prisma);
  const service = new TelegramChannelPublishersService(prisma, sources, {
    workspace: async () => 'ws',
  } as never);
  const sender = async (refused: string[] = []) =>
    selectManagedPostPublishingSource(
      await sources.sourcesForChannel('ws', 'channel'),
      {
        requiresBotApi: true,
        refusedSenders: new Set(refused.map((id) => `BOT:${id}`)),
      },
    )?.sourceId;
  const order = () =>
    Object.fromEntries(rows.map((row) => [row.sourceId, row.publishingOrder]));
  return { service, sender, order, updated };
}

describe('channel publishers order', () => {
  it('leaves unassigned fallback bots untouched when changing assigned publishers', async () => {
    const { service, updated } = setup();
    await service.setOrder('user', 'channel', ['bot-b']);
    expect(updated).not.toContain('bot-a');
    expect(updated).not.toContain('bot-c');
  });
  it('changes which bot publishes: primary, then reserve, then unassigned', async () => {
    const { service, sender, order } = setup();

    await service.setOrder('user', 'channel', ['bot-b', 'bot-c']);

    expect(await sender()).toBe('bot-b');
    expect(await sender(['bot-b'])).toBe('bot-c');
    expect(await sender(['bot-b', 'bot-c'])).toBe('bot-a');

    await service.setOrder('user', 'channel', ['bot-c', 'bot-b']);

    expect(await sender()).toBe('bot-c');
    await service.setOrder('user', 'channel', ['bot-a']);
    expect(order()).toEqual({
      'bot-a': 1,
      'bot-b': null,
      'bot-c': null,
      account: null,
    });
  });

  it('rejects a source that is not a bot of the channel and keeps the order', async () => {
    const { service, order } = setup();
    await service.setOrder('user', 'channel', ['bot-b']);

    for (const id of ['account', 'foreign-bot']) {
      await expect(
        service.setOrder('user', 'channel', ['bot-a', id]),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    expect(order()['bot-b']).toBe(1);
    expect(order()['bot-a']).toBeNull();
  });

  it('does not touch a channel of another workspace', async () => {
    const { service } = setup();
    await expect(
      service.setOrder('user', 'other-channel', []),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('requires channels.editAny', async () => {
    const setOrder = jest.fn();
    const controller = new TelegramChannelPublishersController(
      { setOrder } as never,
      {
        require: jest.fn(async (_userId: string, key: string) => {
          if (key === 'channels.editAny') throw new ForbiddenException(key);
        }),
      } as never,
    );

    await expect(
      controller.setOrder({ sub: 'user', email: 'u@example.test' }, 'channel', {
        botSourceIds: [],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(setOrder).not.toHaveBeenCalled();
  });
});
