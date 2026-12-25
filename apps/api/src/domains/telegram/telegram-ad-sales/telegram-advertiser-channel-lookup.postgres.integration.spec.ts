import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramAdvertiserChannelLookupService } from './telegram-advertiser-channel-lookup.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? describe : describe.skip)('channel lookup in PostgreSQL', () => {
  let db: PrismaClient;
  const workspaces: string[] = [];
  const previews = { read: jest.fn() };
  const seen = (over: object = {}) => ({
    title: 'Seen',
    photoUrl: null,
    telegramChatId: null,
    admin: false,
    ...over,
  });
  const link = () => `t.me/+${randomUUID()}`;
  const asked = () =>
    previews.read.mock.calls.map(
      ([credentials]: [{ apiId: string }]) => credentials.apiId,
    );

  const workspace = async () => {
    const { id } = await db.workspace.create({
      data: { name: `lookup-${randomUUID()}` },
    });
    workspaces.push(id);
    const { id: client } = await db.telegramAdvertiser.create({
      data: { workspaceId: id, displayName: 'client' },
    });
    const channels = new TelegramAdvertiserChannelsService(
      db as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve(id) } as never,
      new TelegramAdvertiserChannelLookupService(
        db as never,
        { decrypt: () => 'x' } as never,
        previews as never,
      ),
    );
    return { id, client, channels };
  };
  const account = (
    workspaceId: string,
    apiId: string,
    telegramUserId: string,
    mtprotoPublishingEnabled: boolean,
  ) =>
    db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: apiId,
        apiId,
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
        sessionEncrypted: 'x',
        sessionIv: 'x',
        sessionAuthTag: 'x',
        status: 'connected',
        telegramUserId,
        mtprotoPublishingEnabled,
      },
    });

  beforeAll(() => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
  });
  beforeEach(() => previews.read.mockReset().mockResolvedValue(seen()));
  afterAll(async () => {
    await db?.scheduledTaskLease.deleteMany({
      where: { taskKey: 'telegram.client_channel_preview' },
    });
    await db?.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await db?.$disconnect();
  });

  it('never looks through an account that publishes, here or in another workspace', async () => {
    const here = await workspace();
    const there = await workspace();
    const person = randomUUID();
    await account(here.id, 'publishes-here', randomUUID(), true);
    await account(here.id, 'publishes-there', person, false);
    await account(there.id, 'other-side', person, true);
    await expect(
      here.channels.create('user', here.client, { url: link() }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_NAME_REQUIRED', problem: 'ACCOUNTS_PUBLISH' },
    });
    expect(previews.read).not.toHaveBeenCalled();

    await account(here.id, 'free', randomUUID(), false);
    const channel = await here.channels.create('user', here.client, {
      url: link(),
    });
    expect(asked()).toEqual(['free']);
    // The accounts that publish were not asked, so nobody knows about them.
    expect(channel).toMatchObject({ access: null, accessCheckedAt: null });
  });

  it('spends one pass of an account for all people and workspaces', async () => {
    const person = randomUUID();
    const one = await workspace();
    const two = await workspace();
    await account(one.id, 'one', person, false);
    await account(two.id, 'two', person, false);
    previews.read.mockResolvedValue({ problem: 'EXPIRED' });
    const url = link();
    const tries = await Promise.allSettled([
      one.channels.create('user', one.client, { url }),
      two.channels.create('user', two.client, { url }),
    ]);
    expect(tries.every((item) => item.status === 'rejected')).toBe(true);
    // A failed attempt leaves no row behind, and its repeat asks nothing either.
    await expect(
      one.channels.create('user', one.client, { url }),
    ).rejects.toMatchObject({ response: { problem: 'LIMITED' } });
    expect(previews.read).toHaveBeenCalledTimes(1);
  });

  it('lets an account rest after Telegram limited it', async () => {
    const person = randomUUID();
    const one = await workspace();
    await account(one.id, 'limited', person, false);
    previews.read.mockResolvedValue({ problem: 'LIMITED', waitSeconds: 7200 });
    await expect(
      one.channels.create('user', one.client, { url: link() }),
    ).rejects.toMatchObject({ response: { problem: 'LIMITED' } });
    const rest = await db.scheduledTaskLease.findFirst({
      where: {
        lockKey: { endsWith: person },
        expiresAt: { gt: new Date(Date.now() + 7_100_000) },
      },
    });
    expect(rest).not.toBeNull();
  });

  it('calls our own channel accessible only by a right seen at the account', async () => {
    const own = await workspace();
    const { id: accountId } = await account(own.id, 'own', randomUUID(), true);
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId: own.id,
        title: 'Ours',
        username: `own_${randomUUID().slice(0, 8)}`,
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId: own.id,
        telegramChannelId: channel.id,
        telegramUserAccountIntegrationId: accountId,
      },
    });
    const saved = await own.channels.create('user', own.client, {
      url: `t.me/${channel.username}`,
    });
    expect(saved).toMatchObject({
      title: 'Ours',
      telegramChannelId: channel.id,
      access: null,
    });
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId: own.id,
        channelId: channel.id,
        sourceId: accountId,
        sourceType: 'MTPROTO',
        canManageInviteLinks: true,
      },
    });
    const again = await own.channels.check('user', own.client, saved.id);
    expect(again.channel.access).toBe('ADMIN');
    expect(previews.read).not.toHaveBeenCalled();
  });

  it.each([
    ['failed', { problem: 'UNAVAILABLE' }, 'UNAVAILABLE'],
    ['incomplete', seen(), null],
  ])(
    'keeps the day of the last real answer after a %s check',
    async (_kind, answer, problem) => {
      const here = await workspace();
      const saved = await here.channels.create('user', here.client, {
        title: 'Channel',
        url: link(),
      });
      const accessCheckedAt = new Date('2026-12-01T10:00:00Z');
      await db.telegramAdvertiserChannel.update({
        where: { id: saved.id },
        data: { access: 'ADMIN', accessCheckedAt },
      });
      await account(here.id, 'publishes', randomUUID(), true);
      await account(here.id, 'free', randomUUID(), false);
      previews.read.mockResolvedValue(answer);
      const checked = await here.channels.check('user', here.client, saved.id);
      expect(checked).toMatchObject({
        problem,
        channel: {
          access: 'ADMIN',
          accessCheckedAt: accessCheckedAt.toISOString(),
        },
      });
    },
  );

  it('puts two links to one chat, added at the same moment, into one channel', async () => {
    const here = await workspace();
    await account(here.id, 'first', randomUUID(), false);
    await account(here.id, 'second', randomUUID(), false);
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    let waiting = 0;
    previews.read.mockImplementation(async () => {
      if (++waiting === 2) release();
      await both;
      return seen({ telegramChatId: '900', admin: true });
    });
    const saved = await Promise.all(
      [link(), link()].map((url) =>
        here.channels.create('user', here.client, { url }),
      ),
    );
    expect(saved[0].id).toBe(saved[1].id);
    const [channel, ...rest] = await here.channels.list('user', here.client);
    expect(rest).toEqual([]);
    expect(channel.links).toHaveLength(2);
  });

  it('sees a channel just added to Nexeloq at once, without asking Telegram again', async () => {
    const here = await workspace();
    await account(here.id, 'free', randomUUID(), false);
    previews.read.mockResolvedValue(
      seen({ telegramChatId: '901', admin: true }),
    );
    const saved = await here.channels.create('user', here.client, {
      url: link(),
    });
    expect(saved).toMatchObject({ access: 'ADMIN', telegramChannelId: null });
    const added = await db.telegramChannel.create({
      data: {
        workspaceId: here.id,
        title: 'Added',
        telegramChatId: '-100901',
      },
    });
    const checked = await here.channels.check('user', here.client, saved.id);
    expect(checked).toMatchObject({
      problem: null,
      channel: { access: 'ADMIN', telegramChannelId: added.id },
    });
    expect(previews.read).toHaveBeenCalledTimes(1);
  });
});
