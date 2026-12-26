import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramBotInviteCountersService } from '../telegram-channels/telegram-bot-invite-counters.service';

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
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(database!).hostname)) throw new Error('Tests require a local database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: database! }) });
    service = new TelegramBotInviteCountersService(db as never);
  });
  afterAll(async () => db.$disconnect());
  beforeEach(async () => {
    workspaceId = (await db.workspace.create({ data: { name: `ZZ-10053-${randomUUID()}` } })).id;
    channelId = (await db.telegramChannel.create({ data: { workspaceId, title: 'Test', telegramChatId: chatId } })).id;
    url = `https://t.me/+${randomUUID().replace(/-/g, '')}`;
  });
  afterEach(async () => {
    await db.telegramBotInviteEvent.deleteMany({ where: { chatId, url } });
    await db.workspace.delete({ where: { id: workspaceId } });
  });

  async function link() {
    return db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true } });
  }
  const event = (id: number, when: Date) => ({ botId, updateId: String(id), chatId, url, telegramUserId: String(id), kind: 'REQUEST' as const, occurredAt: when });

  it('deduplicates webhook delivery and applies events that arrived before the link', async () => {
    const when = new Date(Date.now() - 3_000);
    await service.record(event(1, when));
    const created = await link();
    await service.applyPending(created.id, chatId, url);
    await service.applyPending(created.id, chatId, url);
    await service.record(event(1, when));
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedCount).toBe(1);
  });

  it('updates request and join counts without double counting a repeated webhook', async () => {
    const created = await link();
    const when = new Date(Date.now() - 3_000);
    await service.record(event(30, when));
    const join = { ...event(31, new Date()), kind: 'JOIN' as const, telegramUserId: '30' };
    await service.record(join);
    await service.record(join);
    expect(await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
      joinedCount: 1, requestedCount: 0, joinedObserved: false, requestedObserved: false,
    });
  });

  it('keeps the known zero requests confirmed for direct-join links', async () => {
    const created = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: false, requestedCount: 0, requestedObserved: true, botEventsInitializedAt: new Date() } });
    await service.record({ ...event(51, new Date()), kind: 'JOIN' });
    expect(await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ joinedCount: 1, requestedCount: 0, requestedObserved: true });
  });

  it('creates a link and applies an earlier event atomically only once', async () => {
    await service.record(event(3, new Date(Date.now() - 3_000)));
    const saved = await service.upsertSnapshot({
      workspaceId, channelId, chatId, url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true },
      update: {},
    });
    expect(saved.link.requestedCount).toBe(1);
    await service.applyPending(saved.link.id, chatId, url);
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: saved.link.id } })).requestedCount).toBe(1);
  });

  it('rebases the first imported snapshot over events received after its read', async () => {
    const finishedAt = new Date(Date.now() - 3_000);
    const startedAt = new Date(finishedAt.getTime() - 1_000);
    await service.record(event(52, new Date(Date.now() - 1_000)));
    const saved = await service.upsertSnapshot({
      workspaceId, channelId, chatId, url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true, requestedCount: 4, requestedObservedAt: new Date(), requestedObserved: true },
      update: {}, requested: { value: 4, startedAt, finishedAt },
    });
    expect(saved.snapshotWritten).toBe(true);
    expect(saved.link.requestedCount).toBe(5);
  });

  it('updates links in both workspaces for the same Telegram channel', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({ data: { name: `ZZ-10053-${randomUUID()}` } });
    try {
      const otherChannel = await db.telegramChannel.create({ data: { workspaceId: otherWorkspace.id, title: 'Test', telegramChatId: chatId } });
      const second = await db.telegramInviteLink.create({ data: { workspaceId: otherWorkspace.id, telegramChannelId: otherChannel.id, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true } });
      await service.record(event(2, new Date()));
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: first.id } })).requestedCount).toBe(1);
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: second.id } })).requestedCount).toBe(1);
    } finally { await db.workspace.delete({ where: { id: otherWorkspace.id } }); }
  });

  it('only updates channels connected to the bot in the cached workspace set', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({ data: { name: `ZZ-10053-${randomUUID()}` } });
    try {
      const otherChannel = await db.telegramChannel.create({ data: { workspaceId: otherWorkspace.id, title: 'Test', telegramChatId: chatId } });
      const second = await db.telegramInviteLink.create({ data: { workspaceId: otherWorkspace.id, telegramChannelId: otherChannel.id, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true } });
      await service.record(event(4, new Date()), [{ id: channelId, workspaceId }]);
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: first.id } })).requestedCount).toBe(1);
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: second.id } })).requestedCount).toBe(0);
    } finally { await db.workspace.delete({ where: { id: otherWorkspace.id } }); }
  });

  it('deduplicates independently when a second workspace receives the same update later', async () => {
    const first = await link();
    const otherWorkspace = await db.workspace.create({ data: { name: `ZZ-10053-${randomUUID()}` } });
    try {
      const otherChannel = await db.telegramChannel.create({ data: { workspaceId: otherWorkspace.id, title: 'Test', telegramChatId: chatId } });
      const second = await db.telegramInviteLink.create({ data: { workspaceId: otherWorkspace.id, telegramChannelId: otherChannel.id, url, name: 'Test', creatorTelegramUserId: botId, createsJoinRequest: true } });
      const update = event(9, new Date());
      await service.record(update, [{ id: channelId, workspaceId }]);
      await service.record(update, [{ id: channelId, workspaceId }, { id: otherChannel.id, workspaceId: otherWorkspace.id }]);
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: first.id } })).requestedCount).toBe(1);
      expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: second.id } })).requestedCount).toBe(1);
    } finally { await db.workspace.delete({ where: { id: otherWorkspace.id } }); }
  });

  it('serializes a snapshot with an event that occurred after its read', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await Promise.all([
      service.applySnapshot(created.id, chatId, url, { value: 5, startedAt: new Date(now - 4_000), finishedAt: new Date(now - 3_000) }),
      service.record(event(5, new Date(now - 1_000))),
    ]);
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedCount).toBe(6);
  });

  it('saves the reconciled snapshot and leaves newer values intact', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record(event(6, new Date(now - 1_000)));
    const base = { workspaceId, channelId, chatId, url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test' }, update: {},
      requested: { value: 5, startedAt: new Date(now - 4_000), finishedAt: new Date(now - 3_000) } };
    const saved = await service.upsertSnapshot(base);
    expect(saved.link.requestedCount).toBe(6);
    const rows = await db.telegramInviteLinkSnapshot.findMany({ where: { inviteLinkId: created.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.requestedCount).toBe(6);
    await service.upsertSnapshot({ ...base, requested: { value: 99, startedAt: new Date(now - 8_000), finishedAt: new Date(now - 7_000) } });
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedCount).toBe(6);
  });

  it('keeps bot counts but marks an unreadable refresh unconfirmed', async () => {
    const created = await link();
    await db.telegramInviteLink.update({ where: { id: created.id }, data: { joinedCount: 6, requestedCount: 4, joinedObserved: true, requestedObserved: true } });
    const saved = await service.upsertSnapshot({ workspaceId, channelId, chatId, url,
      create: { workspaceId, telegramChannelId: channelId, url, name: 'Test' }, update: {}, joinedUnconfirmed: true, requestedUnconfirmed: true });
    expect(saved.link).toMatchObject({ joinedCount: 6, requestedCount: 4, joinedObserved: false, requestedObserved: false });
  });

  it('marks a read-window request unconfirmed regardless of delivery order', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    const window = { value: 5, startedAt: new Date(now - 4_000), finishedAt: new Date(now - 2_000) };
    await service.record(event(7, new Date(now - 3_000)));
    await service.applySnapshot(created.id, chatId, url, window);
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedObserved).toBe(false);
    await db.telegramInviteLink.update({ where: { id: created.id }, data: { requestedObserved: true } });
    await service.record(event(8, new Date(now - 3_000)));
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedObserved).toBe(false);
  });

  it('reconciles events after the read and ignores older or incomplete reads', async () => {
    const created = await link();
    const now = Math.floor(Date.now() / 1000) * 1000;
    await service.record(event(11, new Date(now - 5_000)));
    await service.record(event(12, new Date(now - 3_000)));
    await service.record(event(13, new Date(now - 1_000)));
    const startedAt = new Date(now - 4_000);
    const finishedAt = new Date(now - 2_500);
    await service.applySnapshot(created.id, chatId, url, { value: 5, startedAt, finishedAt });
    await service.applySnapshot(created.id, chatId, url, { value: 99, startedAt: new Date(now - 8_000), finishedAt: new Date(now - 7_000) });
    await service.applySnapshot(created.id, chatId, url, null);
    const saved = await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } });
    expect(saved.requestedCount).toBe(6);
    expect(saved.requestedObserved).toBe(false);
    expect(saved.requestedObservedAt).toEqual(finishedAt);
  });

  it('drops old events without changing counters or accepting an expired snapshot', async () => {
    const created = await link();
    const current = new Date();
    await service.record(event(20, current));
    await service.cleanup(new Date(current.getTime() + 8 * 86_400_000));
    await service.applySnapshot(created.id, chatId, url, { value: 0, startedAt: new Date(current.getTime() - 9 * 86_400_000), finishedAt: new Date(current.getTime() - 8 * 86_400_000) });
    await service.record(event(21, new Date(current.getTime() - 8 * 86_400_000)));
    expect((await db.telegramInviteLink.findUniqueOrThrow({ where: { id: created.id } })).requestedCount).toBe(1);
    expect(await db.telegramBotInviteEvent.count({ where: { chatId, url } })).toBe(0);
  });
});
