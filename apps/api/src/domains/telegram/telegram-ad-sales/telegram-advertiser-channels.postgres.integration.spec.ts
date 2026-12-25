import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  assertClientLinks,
  moveClientLinks,
} from './telegram-advertiser-link-rules';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? describe : describe.skip)('client channels in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let links: TelegramAdvertiserLinksService;
  let channels: TelegramAdvertiserChannelsService;
  const lookup = { find: jest.fn() };
  const client = async () =>
    (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: `client-${randomUUID()}` },
      })
    ).id;
  const add = (advertiserId: string, title: string, link: string) =>
    channels.create('user', advertiserId, { title, url: link });
  const merge = (source: string, target: string) =>
    db.$transaction((tx) => moveClientLinks(tx, workspaceId, source, target));

  beforeAll(async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    workspaceId = (
      await db.workspace.create({ data: { name: `channels-${randomUUID()}` } })
    ).id;
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    } as never;
    links = new TelegramAdvertiserLinksService(db as never, workspace);
    channels = new TelegramAdvertiserChannelsService(
      db as never,
      workspace,
      lookup as never,
    );
  });
  beforeEach(() => lookup.find.mockReset().mockResolvedValue({}));
  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  it('saves a channel with the link it was added by, then any number of named links', async () => {
    const dima = await client();
    const channel = await add(dima, ' Новости ', 't.me/+First');
    expect(channel).toMatchObject({ title: 'Новости', lastUsedAt: null });
    expect(channel.links.map((link) => link.url)).toEqual(['t.me/+First']);
    for (const name of ['Утро', 'Вечер'])
      await links.create('user', dima, {
        channelId: channel.id,
        name,
        url: `t.me/+${name === 'Утро' ? 'AM' : 'PM'}`,
      });
    const [saved] = await channels.list('user', dima);
    expect(saved.links.map((link) => link.name).sort()).toEqual(
      ['Вечер', 'Утро', null].sort(),
    );
    expect(saved.links.every((link) => link.channelName === 'Новости')).toBe(
      true,
    );
  });

  it('leaves no channel behind when its link is refused', async () => {
    const dima = await client();
    await add(dima, 'One', 't.me/+Same');
    await expect(add(dima, 'Two', 't.me/joinchat/Same')).rejects.toThrow(
      'This client already has this link',
    );
    await expect(add(dima, 'Three', 'не ссылка')).rejects.toThrow('not a link');
    const race = await Promise.allSettled([
      add(dima, 'Four', 't.me/+Race'),
      add(dima, 'Five', 't.me/+Race'),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await channels.list('user', dima)).toHaveLength(2);
  });

  it('takes a link saved before channels into the new channel and keeps its day', async () => {
    const dima = await client();
    const old = await links.create('user', dima, {
      channelName: 'Старое имя',
      url: 't.me/+Old',
      addedOn: '2026-12-01',
    });
    const channel = await add(dima, 'Новое имя', 't.me/+Old');
    expect(channel.links).toEqual([
      expect.objectContaining({
        id: old.id,
        channelName: 'Новое имя',
        addedOn: '2026-12-01',
      }),
    ]);
  });

  it('shows the new name on every link after a rename', async () => {
    const dima = await client();
    const channel = await add(dima, 'Before', 't.me/+Rename');
    await channels.rename('user', dima, channel.id, 'After');
    const [link] = await links.list('user', dima);
    expect(link).toMatchObject({ channelName: 'After', channelId: channel.id });
    await expect(
      channels.rename('user', dima, channel.id, '  '),
    ).rejects.toThrow('Channel name is required');
  });

  it('takes an archived channel and its links out of use and brings them back', async () => {
    const dima = await client();
    const channel = await add(dima, 'Paused', 't.me/+Paused');
    const placed = [{ advertiserLinkId: channel.links[0].id }];
    await channels.setArchived('user', dima, channel.id, true);
    expect(await channels.list('user', dima)).toEqual([]);
    expect(await links.list('user', dima)).toEqual([]);
    await expect(
      assertClientLinks(db, workspaceId, dima, placed),
    ).rejects.toThrow('does not belong to this client');
    await expect(
      links.create('user', dima, { channelId: channel.id, url: 't.me/+New' }),
    ).rejects.toThrow('Channel not found');
    // Restoring one of its links means the channel is needed again.
    await links.setArchived('user', dima, placed[0].advertiserLinkId, false);
    expect(await channels.list('user', dima)).toHaveLength(1);
    await expect(
      assertClientLinks(db, workspaceId, dima, placed),
    ).resolves.toBeUndefined();
  });

  it("never uses another client's channel", async () => {
    const dima = await client();
    const olya = await client();
    const channel = await add(dima, 'Dima', 't.me/+DimaOnly');
    const link = { channelId: channel.id, url: 't.me/+Olya' };
    await expect(links.create('user', olya, link)).rejects.toThrow(
      'Channel not found',
    );
    const own = await links.create('user', olya, {
      channelName: 'Olya',
      url: 't.me/+OlyaOwn',
    });
    await expect(
      links.update('user', olya, own.id, { channelId: channel.id }),
    ).rejects.toThrow('Channel not found');
    await expect(
      channels.rename('user', olya, channel.id, 'x'),
    ).rejects.toThrow('Channel not found');
  });

  it('joins the same channel of two merged clients, by chat or by a shared link', async () => {
    const source = await client();
    const target = await client();
    const chatOf = (id: string, telegramChatId: string) =>
      db.telegramAdvertiserChannel.update({
        where: { id },
        data: { telegramChatId },
      });
    const byChat = await add(source, 'Chat copy', 't.me/+ChatA');
    const chatKept = await add(target, 'Chat', 't.me/+ChatB');
    await chatOf(byChat.id, '-1001');
    await chatOf(chatKept.id, '-1001');
    const byLink = await add(source, 'Link copy', 't.me/+Both');
    await links.create('user', source, {
      channelId: byLink.id,
      url: 't.me/+Extra',
    });
    await chatOf(byLink.id, '-1002');
    const linkKept = await add(target, 'Link', 't.me/+Both');
    await channels.setArchived('user', target, linkKept.id, true);
    await add(source, 'Only source', 't.me/+Alone');
    await merge(source, target);

    const rows = await channels.list('user', target);
    expect(
      rows
        .map((row) => [row.title, row.links.map((link) => link.url).sort()])
        .sort(),
    ).toEqual([
      ['Chat', ['t.me/+ChatA', 't.me/+ChatB']],
      ['Link', ['t.me/+Both', 't.me/+Extra']],
      ['Only source', ['t.me/+Alone']],
    ]);
    expect(
      await db.telegramAdvertiserChannel.findUniqueOrThrow({
        where: { id: linkKept.id },
      }),
    ).toMatchObject({ telegramChatId: '-1002' });
    expect(
      await db.telegramAdvertiserChannel.count({
        where: { advertiserId: source },
      }),
    ).toBe(0);
  });

  it('gives a merged link without a channel the channel of its copy', async () => {
    const source = await client();
    const target = await client();
    const channel = await add(source, 'Named', 't.me/+Loose');
    await links.create('user', target, {
      channelName: 'Loose',
      url: 't.me/+Loose',
    });
    await merge(source, target);
    expect(await links.list('user', target)).toEqual([
      expect.objectContaining({ channelId: channel.id, channelName: 'Named' }),
    ]);
  });

  it('names the channel as Telegram does, and asks for a name when it cannot', async () => {
    const dima = await client();
    lookup.find.mockResolvedValueOnce({
      title: 'From Telegram',
      photoUrl: 'data:image/webp;base64,AA',
      telegramChatId: '501',
      access: 'NONE',
    });
    const seen = await channels.create('user', dima, { url: 't.me/+Seen' });
    expect(seen).toMatchObject({
      title: 'From Telegram',
      photoUrl: 'data:image/webp;base64,AA',
      access: 'NONE',
    });
    lookup.find.mockResolvedValueOnce({ problem: 'EXPIRED' });
    await expect(
      channels.create('user', dima, { url: 't.me/+Expired' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_NAME_REQUIRED', problem: 'EXPIRED' },
    });
    expect(await channels.list('user', dima)).toHaveLength(1);
    // Named by a person: saved without asking Telegram again.
    await add(dima, 'By hand', 't.me/+Expired');
    expect(lookup.find).toHaveBeenLastCalledWith(
      workspaceId,
      't.me/+Expired',
      false,
    );
  });

  it('puts a second link to a channel the client has into that channel', async () => {
    const dima = await client();
    lookup.find.mockResolvedValue({ title: 'Same', telegramChatId: '502' });
    const first = await channels.create('user', dima, { url: 't.me/+S1' });
    await channels.setArchived('user', dima, first.id, true);
    const second = await channels.create('user', dima, { url: 't.me/+S2' });
    expect(second).toMatchObject({ id: first.id, archivedAt: null });
    expect(second.links).toHaveLength(2);
  });

  it('asks nothing about a link that is already saved', async () => {
    const dima = await client();
    await add(dima, 'One', 't.me/+Known');
    lookup.find.mockClear();
    await expect(
      channels.create('user', dima, { url: 't.me/joinchat/Known' }),
    ).rejects.toThrow('This client already has this link');
    expect(lookup.find).not.toHaveBeenCalled();
  });

  it('checks the access again once a minute and keeps the name a person gave', async () => {
    const dima = await client();
    const channel = await add(dima, 'My name', 't.me/+Check');
    await links.create('user', dima, {
      channelId: channel.id,
      url: 't.me/+Check2',
    });
    lookup.find
      .mockReset()
      .mockResolvedValueOnce({ problem: 'EXPIRED' })
      .mockResolvedValue({
        title: 'Telegram name',
        telegramChatId: '503',
        access: 'ADMIN',
      });
    const at = new Date('2026-12-25T12:00:00Z');
    const again = await channels.check('user', dima, channel.id, at);
    expect(again).toMatchObject({
      problem: null,
      channel: { title: 'My name', access: 'ADMIN' },
    });
    expect(lookup.find).toHaveBeenCalledTimes(2);
    await channels.check('user', dima, channel.id, new Date(+at + 30_000));
    expect(lookup.find).toHaveBeenCalledTimes(2);
    await channels.check('user', dima, channel.id, new Date(+at + 61_000));
    expect(lookup.find).toHaveBeenCalledTimes(3);
    await expect(
      channels.check('user', await client(), channel.id),
    ).rejects.toThrow('Channel not found');
  });
});
