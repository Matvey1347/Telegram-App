import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramBotInviteCountersService } from '../telegram-channels/telegram-bot-invite-counters.service';
import { TelegramSystemBotInviteEventsService } from './telegram-system-bot-invite-events.service';
import { OperationalHistoryRetentionService } from '../telegram-bots/core/operational-history-retention.service';

const database = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = database ? describe : describe.skip;
integration('bot invite counters and owner snapshots', () => {
  let db: PrismaClient;
  let service: TelegramBotInviteCountersService;
  let workspaceId: string;
  let channelId: string;
  let url: string;
  const botId = '90001';
  const chatId = '1234567890';

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(database!).hostname)
    )
      throw new Error('Tests require a local database');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    service = new TelegramBotInviteCountersService(db as never);
  });
  afterAll(async () => db.$disconnect());
  beforeEach(async () => {
    workspaceId = (
      await db.workspace.create({ data: { name: `ZZ-10053-${randomUUID()}` } })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'Test', telegramChatId: chatId },
      })
    ).id;
    url = `https://t.me/+${randomUUID().replace(/-/g, '')}`;
  });
  afterEach(async () => {
    await db.telegramBotInviteEvent.deleteMany({ where: { chatId, url } });
    await db.workspace.delete({ where: { id: workspaceId } });
  });

  async function link() {
    return db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        url,
        name: 'Test',
        creatorTelegramUserId: botId,
        createsJoinRequest: true,
      },
    });
  }
  const event = (id: number, when: Date) => ({
    botId,
    updateId: String(id),
    chatId,
    url,
    telegramUserId: String(id),
    kind: 'REQUEST' as const,
    occurredAt: when,
  });

  it('deduplicates webhook delivery and applies events that arrived before the link', async () => {
    const when = new Date(Date.now() - 3_000);
    await service.record(event(1, when));
    const created = await link();
    await service.applyPending(created.id, chatId, url);
    await service.applyPending(created.id, chatId, url);
    await service.record(event(1, when));
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(1);
  });

  it('updates request and join counts without double counting a repeated webhook', async () => {
    const created = await link();
    const when = new Date(Date.now() - 3_000);
    await service.record(event(30, when));
    const join = {
      ...event(31, new Date()),
      kind: 'JOIN' as const,
      telegramUserId: '30',
    };
    await service.record(join);
    await service.record(join);
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({
      joinedCount: 1,
      requestedCount: 0,
      joinedObserved: false,
      requestedObserved: false,
    });
  });
  it('persists and counts a burst for one link in a single batch', async () => {
    const created = await link();
    const when = new Date(Date.now() - 3_000);
    const batch = Array.from({ length: 40 }, (_, index) => ({
      event: event(index + 100, when),
      channels: [{ id: channelId, workspaceId }],
    }));
    expect(await service.recordBatch(batch)).toEqual(Array(40).fill(true));
    expect(await service.recordBatch(batch)).toEqual(Array(40).fill(false));
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({ requestedCount: 40, requestedObserved: false });
  });

  it('keeps unrelated waiting requests when a request and its join share a batch', async () => {
    const created = await link();
    const when = new Date(Date.now() - 3_000);
    await service.record(event(200, when));
    const request = { ...event(201, when), telegramUserId: '201' };
    const join = {
      ...event(202, new Date(when.getTime() + 1_000)),
      telegramUserId: '201',
      kind: 'JOIN' as const,
    };
    const channels = [{ id: channelId, workspaceId }];
    await service.recordBatch([
      { event: join, channels },
      { event: request, channels },
    ]);
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({ joinedCount: 1, requestedCount: 1 });
  });

  it('handles webhook request and join, then reconciles an owner snapshot', async () => {
    const created = await link();
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId: 'system-bot-production',
        sourceType: 'BOT',
        role: 'ADMIN',
        canInviteUsers: true,
      },
    });
    const handler = new TelegramSystemBotInviteEventsService(
      db as never,
      service,
    );
    const seconds = Math.floor(Date.now() / 1000);
    const invite_link = { invite_link: url, creator: { id: Number(botId) } };
    const chat = { id: Number(`-100${chatId}`), type: 'channel' };
    const request = {
      update_id: 50,
      chat_join_request: {
        chat,
        from: { id: 501 },
        date: seconds - 4,
        invite_link,
      },
    };
    const join = {
      update_id: 51,
      chat_member: {
        chat,
        date: seconds - 3,
        invite_link,
        old_chat_member: { status: 'left', user: { id: 501 } },
        new_chat_member: { status: 'member', user: { id: 501 } },
      },
    };
    await handler.handle(request, botId);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(1);
    await handler.handle(join, botId);
    await handler.handle(join, botId);
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({ joinedCount: 1, requestedCount: 0 });
    const startedAt = new Date((seconds - 2) * 1000),
      finishedAt = new Date((seconds - 1) * 1000);
    await service.upsertSnapshot({
      workspaceId,
      channelId,
      chatId,
      url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test' },
      update: {},
      joined: { value: 1, startedAt, finishedAt },
      requested: { value: 0, startedAt, finishedAt },
    });
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({
      joinedCount: 1,
      requestedCount: 0,
      joinedObserved: true,
      requestedObserved: true,
    });
  });
  it('does not count an approved request delivered after its join event', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record({
      ...event(41, new Date(now - 1_000)),
      kind: 'JOIN',
      telegramUserId: '30',
    });
    await service.record({
      ...event(40, new Date(now - 2_000)),
      telegramUserId: '30',
    });
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({
      joinedCount: 1,
      requestedCount: 0,
      requestedObserved: false,
    });
  });

  it('reconciles the first imported snapshot with events during and after its read', async () => {
    const base = Math.floor(Date.now() / 1000) * 1000;
    const startedAt = new Date(base - 5_000);
    const finishedAt = new Date(base - 3_000);
    await service.record(event(310, new Date(base - 4_000)));
    await service.record(event(311, new Date(base - 2_000)));
    const observedAt = new Date(base);
    const result = await service.upsertSnapshot({
      workspaceId,
      channelId,
      chatId,
      url,
      create: {
        workspaceId,
        telegramChannelId: channelId,
        url,
        name: 'Test',
        creatorTelegramUserId: botId,
        createsJoinRequest: true,
        joinedCount: 2,
        requestedCount: 10,
        joinedObserved: true,
        requestedObserved: true,
        joinedObservedAt: observedAt,
        requestedObservedAt: observedAt,
        lastSyncedAt: observedAt,
      },
      update: {},
      joined: { value: 2, startedAt, finishedAt },
      requested: { value: 10, startedAt, finishedAt },
    });
    expect(result.snapshotWritten).toBe(true);
    expect(result.link).toMatchObject({
      joinedCount: 2,
      requestedCount: 11,
      requestedObserved: false,
      joinedReadStartedAt: startedAt,
      requestedReadStartedAt: startedAt,
    });
    expect(
      await db.telegramInviteLinkSnapshot.count({
        where: { inviteLinkId: result.link.id },
      }),
    ).toBe(1);
  });

  it('keeps the known zero requests confirmed for direct-join links', async () => {
    const created = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: false, requestedCount: 0, requestedObserved: true, botEventsInitializedAt: new Date() } });
    await service.record({ ...event(51, new Date()), kind: 'JOIN' });
    expect(await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ joinedCount: 1, requestedCount: 0, requestedObserved: true });
  });

  it('marks requests unconfirmed after a join when the link type is unknown', async () => {
    const created = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: null, requestedCount: 3, requestedObserved: true, botEventsInitializedAt: new Date() } });
    await service.record({ ...event(53, new Date()), kind: 'JOIN' });
    expect(await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ requestedObserved: false });
  });

  it('keeps direct-link pending zero confirmed when a join overlaps the snapshot', async () => {
    await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: false } });
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record({ ...event(54, new Date(now)), kind: 'JOIN' });
    const saved = await service.upsertSnapshot({ workspaceId, channelId, chatId, url, create: { workspaceId, telegramChannelId: channelId, url, name: 'Test', createsJoinRequest: false }, update: {}, requested: { value: 0, startedAt: new Date(now - 1000), finishedAt: new Date(now + 1000) } });
    expect(saved.link).toMatchObject({ requestedCount: 0, requestedObserved: true });
  });

  it('creates a link and applies an earlier event atomically only once', async () => {
    await service.record(event(3, new Date(Date.now() - 3_000)));
    const saved = await service.upsertSnapshot({
      workspaceId,
      channelId,
      chatId,
      url,
      create: {
        workspaceId,
        telegramChannelId: channelId,
        url,
        name: 'Test',
        creatorTelegramUserId: botId,
        createsJoinRequest: true,
      },
      update: {},
    });
    expect(saved.link.requestedCount).toBe(1);
    await service.applyPending(saved.link.id, chatId, url);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: saved.link.id },
        })
      ).requestedCount,
    ).toBe(1);
  });

  it('applies an earlier bot event to a link saved with the legacy joinchat URL', async () => {
    await service.record(event(10, new Date(Date.now() - 3_000)));
    const alias = url.replace('https://t.me/+', 'https://t.me/joinchat/');
    const created = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        url: alias,
        name: 'Test',
        creatorTelegramUserId: botId,
        createsJoinRequest: true,
      },
    });
    await service.applyPending(created.id, chatId, alias);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(1);
  });

  it('updates links in both workspaces for the same Telegram channel', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({
      data: { name: `ZZ-10053-${randomUUID()}` },
    });
    try {
      const otherChannel = await db.telegramChannel.create({
        data: {
          workspaceId: otherWorkspace.id,
          title: 'Test',
          telegramChatId: chatId,
        },
      });
      const second = await db.telegramInviteLink.create({
        data: {
          workspaceId: otherWorkspace.id,
          telegramChannelId: otherChannel.id,
          url,
          name: 'Test',
          creatorTelegramUserId: botId,
          createsJoinRequest: true,
        },
      });
      await service.record(event(2, new Date()));
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: first.id },
          })
        ).requestedCount,
      ).toBe(1);
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: second.id },
          })
        ).requestedCount,
      ).toBe(1);
    } finally {
      await db.workspace.delete({ where: { id: otherWorkspace.id } });
    }
  });

  it('only updates channels connected to the bot in the cached workspace set', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({
      data: { name: `ZZ-10053-${randomUUID()}` },
    });
    try {
      const otherChannel = await db.telegramChannel.create({
        data: {
          workspaceId: otherWorkspace.id,
          title: 'Test',
          telegramChatId: chatId,
        },
      });
      const second = await db.telegramInviteLink.create({
        data: {
          workspaceId: otherWorkspace.id,
          telegramChannelId: otherChannel.id,
          url,
          name: 'Test',
          creatorTelegramUserId: botId,
          createsJoinRequest: true,
        },
      });
      await service.record(event(4, new Date()), [
        { id: channelId, workspaceId },
      ]);
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: first.id },
          })
        ).requestedCount,
      ).toBe(1);
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: second.id },
          })
        ).requestedCount,
      ).toBe(0);
    } finally {
      await db.workspace.delete({ where: { id: otherWorkspace.id } });
    }
  });

  it('deduplicates independently when a second workspace receives the same update later', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({
      data: { name: `ZZ-10053-${randomUUID()}` },
    });
    try {
      const otherChannel = await db.telegramChannel.create({
        data: {
          workspaceId: otherWorkspace.id,
          title: 'Test',
          telegramChatId: chatId,
        },
      });
      const second = await db.telegramInviteLink.create({
        data: {
          workspaceId: otherWorkspace.id,
          telegramChannelId: otherChannel.id,
          url,
          name: 'Test',
          creatorTelegramUserId: botId,
          createsJoinRequest: true,
        },
      });
      const update = event(9, new Date());
      await service.record(update, [{ id: channelId, workspaceId }]);
      await service.record(update, [
        { id: channelId, workspaceId },
        { id: otherChannel.id, workspaceId: otherWorkspace.id },
      ]);
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: first.id },
          })
        ).requestedCount,
      ).toBe(1);
      expect(
        (
          await db.telegramInviteLink.findUniqueOrThrow({
            where: { id: second.id },
          })
        ).requestedCount,
      ).toBe(1);
    } finally {
      await db.workspace.delete({ where: { id: otherWorkspace.id } });
    }
  });

  it('serializes a snapshot with an event that occurred after its read', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await Promise.all([
      service.applySnapshot(created.id, chatId, url, {
        value: 5,
        startedAt: new Date(now - 4_000),
        finishedAt: new Date(now - 3_000),
      }),
      service.record(event(5, new Date(now - 1_000))),
    ]);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(6);
  });

  it('saves the reconciled snapshot and leaves newer values intact', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record(event(6, new Date(now - 1_000)));
    const base = {
      workspaceId,
      channelId,
      chatId,
      url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test' },
      update: {},
      requested: {
        value: 5,
        startedAt: new Date(now - 4_000),
        finishedAt: new Date(now - 3_000),
      },
    };
    const saved = await service.upsertSnapshot(base);
    expect(saved.link.requestedCount).toBe(6);
    const rows = await db.telegramInviteLinkSnapshot.findMany({
      where: { inviteLinkId: created.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.requestedCount).toBe(6);
    await service.upsertSnapshot({
      ...base,
      requested: {
        value: 99,
        startedAt: new Date(now - 8_000),
        finishedAt: new Date(now - 7_000),
      },
    });
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(6);
  });

  it('keeps bot counts but marks an unreadable refresh unconfirmed', async () => {
    const created = await link();
    await db.telegramInviteLink.update({
      where: { id: created.id },
      data: {
        joinedCount: 6,
        requestedCount: 4,
        joinedObserved: true,
        requestedObserved: true,
      },
    });
    const saved = await service.upsertSnapshot({
      workspaceId,
      channelId,
      chatId,
      url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test' },
      update: {},
      joinedUnconfirmed: true,
      requestedUnconfirmed: true,
    });
    expect(saved.link).toMatchObject({
      joinedCount: 6,
      requestedCount: 4,
      joinedObserved: false,
      requestedObserved: false,
    });
  });

  it('marks a read-window request unconfirmed regardless of delivery order', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    const window = {
      value: 5,
      startedAt: new Date(now - 4_000),
      finishedAt: new Date(now - 2_000),
    };
    await service.record(event(7, new Date(now - 3_000)));
    await service.applySnapshot(created.id, chatId, url, window);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedObserved,
    ).toBe(false);
    await db.telegramInviteLink.update({
      where: { id: created.id },
      data: { requestedObserved: true },
    });
    await service.record(event(8, new Date(now - 3_000)));
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedObserved,
    ).toBe(false);
  });

  it('reconciles events after the read and ignores older or incomplete reads', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record(event(11, new Date(now - 5_000)));
    await service.record(event(12, new Date(now - 3_000)));
    await service.record(event(13, new Date(now - 1_000)));
    const startedAt = new Date(now - 4_000);
    const finishedAt = new Date(now - 2_500);
    await service.applySnapshot(created.id, chatId, url, {
      value: 5,
      startedAt,
      finishedAt,
    });
    await service.applySnapshot(created.id, chatId, url, {
      value: 99,
      startedAt: new Date(now - 8_000),
      finishedAt: new Date(now - 7_000),
    });
    await service.applySnapshot(created.id, chatId, url, null);
    const saved = await db.telegramInviteLink.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(saved.requestedCount).toBe(6);
    expect(saved.requestedObserved).toBe(false);
    expect(saved.requestedObservedAt).toEqual(finishedAt);
  });

  it('removes expired invite events without changing counters or recounting a late delivery', async () => {
    const created = await link();
    const now = new Date();
    const expiredAt = new Date(now.getTime() - 8 * 86_400_000);
    const recent = event(400, new Date(now.getTime() - 1_000));
    const old = event(401, recent.occurredAt);
    await service.record(old);
    await service.record(recent);
    await db.telegramBotInviteEvent.updateMany({
      where: { channelId, updateId: 401n },
      data: { occurredAt: expiredAt },
    });
    await db.telegramBotInviteEvent.updateMany({
      where: { channelId, updateId: 400n },
      data: { occurredAt: new Date(now.getTime() - 6 * 86_400_000) },
    });
    const retention = new OperationalHistoryRetentionService(db as never);
    await retention.cleanup(now);
    expect(
      await db.telegramBotInviteEvent.count({
        where: { channelId, updateId: 401n },
      }),
    ).toBe(0);
    expect(
      await db.telegramBotInviteEvent.count({
        where: { channelId, updateId: 400n },
      }),
    ).toBe(1);
    expect(await service.record({ ...old, occurredAt: expiredAt })).toBe(false);
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(2);
  });

  it('ignores expired events and snapshots without changing counters', async () => {
    const created = await link();
    const current = new Date();
    await service.record(event(20, current));
    await service.applySnapshot(created.id, chatId, url, {
      value: 0,
      startedAt: new Date(current.getTime() - 9 * 86_400_000),
      finishedAt: new Date(current.getTime() - 8 * 86_400_000),
    });
    await service.record(
      event(21, new Date(current.getTime() - 8 * 86_400_000)),
    );
    expect(
      (
        await db.telegramInviteLink.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).requestedCount,
    ).toBe(1);
    expect(
      await db.telegramBotInviteEvent.count({ where: { chatId, url } }),
    ).toBe(1);
  });
});
