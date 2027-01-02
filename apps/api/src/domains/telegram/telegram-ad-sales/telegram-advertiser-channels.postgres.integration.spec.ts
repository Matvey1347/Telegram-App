import { randomUUID } from 'node:crypto';
import { TelegramInviteExpiredError } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { savePlacementChannels } from '@api/telegram/shared/imports/telegram-placement-channels';
import { ApplicationLogsExceptionFilter } from '../../operations/application-logs/application-logs-exception.filter';
import {
  assertClientLinks,
  moveClientLinks,
} from './telegram-advertiser-link-rules';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

function browserAnswer(error: unknown): unknown {
  const json = jest.fn();
  const response = { setHeader: jest.fn(), status: () => ({ json }) };
  const http = { getRequest: () => ({}), getResponse: () => response };
  new ApplicationLogsExceptionFilter(
    { writeStructured: jest.fn() } as never,
    { get: () => undefined } as never,
  ).catch(error, { switchToHttp: () => http } as never);
  return (json.mock.calls as unknown[][])[0][0];
}

(url ? describe : describe.skip)('client channels in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let links: TelegramAdvertiserLinksService;
  let channels: TelegramAdvertiserChannelsService;
  const pages = { read: jest.fn().mockResolvedValue(null) };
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
    db = testPrismaClient({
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
      pages as never,
    );
  });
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

  it('includes the channel photo when listing links for a sale', async () => {
    const buyer = await client();
    const channel = await add(buyer, 'News', 't.me/+Photo245');
    await db.telegramAdvertiserChannel.update({
      where: { id: channel.id },
      data: { photoUrl: 'https://example.com/avatar.jpg' },
    });
    expect(
      await links.list('user', buyer, new Date(), false, {}),
    ).toMatchObject([
      {
        channelId: channel.id,
        channelPhotoUrl: 'https://example.com/avatar.jpg',
      },
    ]);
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

  it('does not reprice a created deal when the client channel price changes', async () => {
    const advertiserId = await client();
    const channel = await add(advertiserId, 'Leads', 't.me/+LeadPrice');
    await channels.setLeadPrice(
      'user',
      advertiserId,
      channel.id,
      '12.5',
      'UAH',
    );
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserId,
        advertiserName: 'Synthetic client',
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
        dealKind: 'LEADS',
        leadUnitPrice: '12.5',
        leadCount: 2,
      },
    });
    await channels.setLeadPrice('user', advertiserId, channel.id, '20', 'UAH');
    const saved = await db.telegramAdSale.findUniqueOrThrow({
      where: { id: sale.id },
    });
    expect(saved.leadUnitPrice?.toString()).toBe('12.5');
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
    await channels.setLeadPrice('user', source, byChat.id, '12.50', 'UAH');
    await db.telegramAdvertiserChannel.update({
      where: { id: byChat.id },
      data: {
        promoType: {
          create: { workspaceId, name: 'Скидки', nameKey: 'скидки' },
        },
      },
    });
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
    expect(rows.find((row) => row.id === chatKept.id)).toMatchObject({
      leadUnitPrice: '12.5',
      leadCurrency: 'UAH',
      promoType: 'Скидки',
    });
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

  const ownChannel = (
    telegramChatId: string | null,
    urls: string[] = [],
    workspace = workspaceId,
  ) =>
    db.telegramChannel.create({
      data: {
        workspaceId: workspace,
        title: 'Our channel',
        photoUrl: 'https://example.com/ours.png',
        username: `own_${randomUUID().slice(0, 8)}`,
        telegramChatId,
        inviteLinks: {
          create: urls.map((link) => ({
            workspaceId: workspace,
            url: link,
            name: link,
          })),
        },
      },
    });

  it("knows the workspace's own channel by its public name or an invite link", async () => {
    const dima = await client();
    const invite = randomUUID();
    const own = await ownChannel('-100701', [`https://t.me/+${invite}`]);
    const byName = await channels.create('user', dima, {
      url: `https://t.me/${own.username!.toUpperCase()}`,
    });
    expect(byName).toMatchObject({
      title: 'Our channel',
      photoUrl: 'https://example.com/ours.png',
      telegramChannelId: own.id,
    });
    // The second link leads to the same channel, archived or not.
    await channels.setArchived('user', dima, byName.id, true);
    const byInvite = await channels.create('user', dima, {
      url: `t.me/joinchat/${invite}`,
    });
    expect(byInvite).toMatchObject({ id: byName.id, archivedAt: null });
    expect(byInvite.links).toHaveLength(2);
  });

  it('asks for the name of any other channel and saves it as typed', async () => {
    const dima = await client();
    const invite = `t.me/+${randomUUID()}`;
    const { id: other } = await db.workspace.create({
      data: { name: `foreign-${randomUUID()}` },
    });
    try {
      // Another workspace's channel is not ours to show.
      await ownChannel('-100702', [`https://${invite}`], other);
      await expect(
        channels.create('user', dima, { url: invite }),
      ).rejects.toMatchObject({ response: { code: 'CHANNEL_NAME_REQUIRED' } });
      expect(await channels.list('user', dima)).toEqual([]);
      expect(await add(dima, 'By hand', invite)).toMatchObject({
        title: 'By hand',
        photoUrl: null,
        telegramChannelId: null,
      });
    } finally {
      await db.workspace.delete({ where: { id: other } });
    }
  });

  it('puts two links to one chat, added at the same moment, into one channel', async () => {
    const dima = await client();
    const invites = Array.from({ length: 4 }, () => `t.me/+${randomUUID()}`);
    await ownChannel(
      '-100703',
      invites.map((link) => `https://${link}`),
    );
    const saved = await Promise.all(
      invites.map((link) => channels.create('user', dima, { url: link })),
    );
    expect(new Set(saved.map((channel) => channel.id)).size).toBe(1);
    const [channel, ...rest] = await channels.list('user', dima);
    expect(rest).toEqual([]);
    expect(channel.links).toHaveLength(4);
  });

  it('says a saved link is a duplicate before it asks for a name', async () => {
    const dima = await client();
    await add(dima, 'One', 't.me/+Known');
    await expect(
      channels.create('user', dima, { url: 't.me/joinchat/Known' }),
    ).rejects.toThrow('This client already has this link');
  });

  it('keeps a live link in use when its merged copy was in an archived channel', async () => {
    const source = await client();
    const target = await client();
    const hidden = await add(target, 'Archived here', 't.me/+LiveThere');
    await channels.setArchived('user', target, hidden.id, true);
    await links.create('user', source, {
      channelName: 'Live there',
      url: 't.me/+LiveThere',
    });
    await merge(source, target);
    const left = hidden.links[0].id;
    expect(await links.list('user', target)).toEqual([
      expect.objectContaining({
        id: left,
        channelId: null,
        channelName: 'Live there',
      }),
    ]);
    await expect(
      assertClientLinks(db, workspaceId, target, [{ advertiserLinkId: left }]),
    ).resolves.toBeUndefined();
    expect(await channels.list('user', target)).toEqual([]);
  });

  it('does not hide a live link in the archived channel of its merged copy', async () => {
    const source = await client();
    const target = await client();
    const hidden = await add(source, 'Archived there', 't.me/+LiveHere');
    await channels.setArchived('user', source, hidden.id, true);
    const live = await links.create('user', target, {
      channelName: 'Live here',
      url: 't.me/+LiveHere',
    });
    await merge(source, target);
    expect(await links.list('user', target)).toEqual([
      expect.objectContaining({
        id: live.id,
        channelId: null,
        channelName: 'Live here',
      }),
    ]);
    await expect(
      assertClientLinks(db, workspaceId, target, [
        { advertiserLinkId: live.id },
      ]),
    ).resolves.toBeUndefined();
  });

  it('moves a live link out of an archived channel into the live one of its copy', async () => {
    const source = await client();
    const target = await client();
    const live = await add(source, 'Live', 't.me/+TwoChats');
    const hidden = await add(target, 'Archived', 't.me/+TwoChats');
    // Two known chats are two channels, whatever link they share.
    for (const [id, telegramChatId] of [
      [live.id, '-2001'],
      [hidden.id, '-2002'],
    ])
      await db.telegramAdvertiserChannel.update({
        where: { id },
        data: { telegramChatId },
      });
    await channels.setArchived('user', target, hidden.id, true);
    await merge(source, target);
    expect(await links.list('user', target)).toEqual([
      expect.objectContaining({ id: hidden.links[0].id, channelId: live.id }),
    ]);
  });

  it('keeps a link archived when neither client had it in use', async () => {
    const source = await client();
    const target = await client();
    const hidden = await add(target, 'Archived', 't.me/+Neither');
    await channels.setArchived('user', target, hidden.id, true);
    const old = await links.create('user', source, {
      channelName: 'Old',
      url: 't.me/+Neither',
    });
    await links.setArchived('user', source, old.id, true);
    await merge(source, target);
    expect(await links.list('user', target)).toEqual([]);
  });

  it("refuses to rename a channel through its link, and takes the link's other changes", async () => {
    const dima = await client();
    const channel = await add(dima, 'Channel', 't.me/+Edit');
    const { id } = channel.links[0];
    await expect(
      links.update('user', dima, id, { channelName: 'Lost', url: 't.me/+E2' }),
    ).rejects.toThrow('Rename the channel itself');
    expect(await links.list('user', dima)).toEqual([
      expect.objectContaining({ channelName: 'Channel', url: 't.me/+Edit' }),
    ]);
    // The form sends the name it shows with every change.
    await expect(
      links.update('user', dima, id, {
        channelName: ' Channel ',
        url: 't.me/+E2',
      }),
    ).resolves.toMatchObject({ channelName: 'Channel', url: 't.me/+E2' });
  });

  it.each(['source', 'target'])(
    'keeps a link out of use when the %s had it in an archived channel and the other archived the link',
    async (side) => {
      const source = await client();
      const target = await client();
      const [hidden, other] =
        side === 'source' ? [source, target] : [target, source];
      const paused = await add(hidden, 'Paused', 't.me/+Half');
      await links.create('user', hidden, {
        channelId: paused.id,
        url: 't.me/+OnlyPaused',
      });
      await channels.setArchived('user', hidden, paused.id, true);
      const live = await add(other, 'Live', 't.me/+Half');
      await links.create('user', other, {
        channelId: live.id,
        url: 't.me/+Working',
      });
      await links.setArchived('user', other, live.links[0].id, true);
      await merge(source, target);
      const inUse = await links.list('user', target);
      expect(inUse.map((link) => link.url)).toEqual(['t.me/+Working']);
      const gone = await links.list('user', target, new Date(), true);
      expect(gone.map((link) => link.url).sort()).toEqual([
        't.me/+Half',
        't.me/+OnlyPaused',
      ]);
    },
  );

  it('names a channel by its public page at once, with its picture', async () => {
    const dima = await client();
    const hash = randomUUID();
    const page = { title: 'On the page', photoUrl: 'pic', subscribers: 1200 };
    pages.read.mockResolvedValueOnce(page);
    const saved = await channels.create('user', dima, {
      url: `t.me/joinchat/${hash}`,
    });
    expect(pages.read).toHaveBeenLastCalledWith(`+${hash}`, workspaceId, true);
    expect(saved).toMatchObject({ title: 'On the page', photoUrl: 'pic' });
    // One entry: the link the channel was added by is its first link.
    expect(saved.links).toHaveLength(1);
    expect(await links.list('user', dima)).toEqual([
      expect.objectContaining({ channelId: saved.id }),
    ]);
    pages.read.mockResolvedValueOnce(page);
    expect(await add(dima, 'Typed', 't.me/books_public')).toMatchObject({
      title: 'Typed',
      photoUrl: 'pic',
    });
    expect(pages.read).toHaveBeenLastCalledWith(
      'books_public',
      workspaceId,
      true,
    );
  });

  it('tells the browser when the invite has expired without saving anything', async () => {
    const dima = await client();
    pages.read.mockRejectedValueOnce(new TelegramInviteExpiredError());
    const refusal: unknown = await channels
      .create('user', dima, { url: 't.me/+ExpiredTest' })
      .catch((error: unknown) => error);
    expect(browserAnswer(refusal)).toMatchObject({
      statusCode: 422,
      code: 'INVITE_LINK_EXPIRED',
    });
    expect(await channels.list('user', dima)).toEqual([]);
  });

  it('asks for the name when Telegram shows no channel', async () => {
    const dima = await client();
    const refusal: unknown = await channels
      .create('user', dima, { url: 't.me/+Revoked' })
      .catch((error: unknown) => error);
    // The answer the browser gets: the shared filter keeps only known fields.
    expect(browserAnswer(refusal)).toMatchObject({
      statusCode: 422,
      code: 'CHANNEL_NAME_REQUIRED',
    });
    expect(await channels.list('user', dima)).toEqual([]);
  });

  it('reads what Telegram shows about live channels, past a link that stopped working', async () => {
    const dima = await client();
    const shown = await add(dima, 'Shown', 't.me/+Works');
    await links.create('user', dima, {
      channelId: shown.id,
      url: 't.me/+Dead',
      addedOn: '2099-01-01',
    });
    await add(dima, 'Hidden', 'example.com/news');
    const paused = await add(dima, 'Paused', 't.me/+PausedPage');
    await channels.setArchived('user', dima, paused.id, true);
    const page = { title: 'x', photoUrl: 'pic', subscribers: 7 };
    pages.read.mockClear();
    pages.read.mockImplementation((lead: string) =>
      Promise.resolve(lead === '+Works' ? page : null),
    );
    expect(await channels.pages('user', dima)).toEqual([
      { channelId: shown.id, photoUrl: 'pic', subscribers: 7 },
    ]);
    expect(pages.read.mock.calls).toEqual([
      ['+Dead', workspaceId],
      ['+Works', workspaceId],
    ]);
    const other = await add(dima, 'Other', 't.me/+OtherPage');
    pages.read.mockClear();
    expect(await channels.pages('user', dima, shown.id)).toHaveLength(1);
    expect(await channels.pages('user', await client(), other.id)).toEqual([]);
    expect(pages.read).not.toHaveBeenCalledWith('+OtherPage', workspaceId);
    pages.read.mockReset().mockResolvedValue(null);
  });

  it('deletes a channel no deal had, so the same one can be added anew', async () => {
    const dima = await client();
    const channel = await add(dima, 'Trial', 't.me/+Again');
    const extra = await links.create('user', dima, {
      channelId: channel.id,
      url: 't.me/+AgainToo',
    });
    await links.setArchived('user', dima, extra.id, true);
    await channels.remove('user', dima, channel.id);
    expect(await channels.list('user', dima)).toEqual([]);
    expect(await links.list('user', dima, new Date(), true)).toEqual([]);
    const again = await add(dima, 'Trial', 't.me/+Again');
    expect(again.id).not.toBe(channel.id);
    await links.remove('user', dima, again.links[0].id);
    expect(await channels.list('user', dima)).toEqual([
      expect.objectContaining({ id: again.id, links: [] }),
    ]);
  });

  it('never deletes what a deal had: the placement keeps its link', async () => {
    const dima = await client();
    const channel = await add(dima, 'Sold', 't.me/+Sold');
    const { id: advertiserLinkId } = channel.links[0];
    const own = await ownChannel(`-100${Date.now()}`);
    const { placements } = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserId: dima,
        advertiserName: 'Synthetic client',
        settlementCurrency: 'UAH',
        // A cancelled deal is history too.
        status: 'CANCELLED',
        placements: {
          create: {
            workspaceId,
            telegramChannelId: own.id,
            advertiserLinkId,
            scheduledAt: new Date(),
            timezone: 'Europe/Warsaw',
            pricingMode: 'FIXED',
            expectedViews: 0,
            recommendedPrice: 0,
            minimumPrice: 0,
            agreedPrice: 0,
            currency: 'UAH',
          },
        },
      },
      select: { placements: { select: { id: true } } },
    });
    for (const remove of [
      () => channels.remove('user', dima, channel.id),
      () => links.remove('user', dima, advertiserLinkId),
    ])
      await expect(remove()).rejects.toThrow('The link is used in deals');
    expect(await channels.list('user', dima)).toHaveLength(1);
    expect(
      await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placements[0].id },
      }),
    ).toMatchObject({ advertiserLinkId });
  });

  it("deletes nothing of another client or another workspace's", async () => {
    const dima = await client();
    const olya = await client();
    const channel = await add(dima, 'Dima', 't.me/+NotYours');
    await expect(channels.remove('user', olya, channel.id)).rejects.toThrow(
      'Channel not found',
    );
    await expect(
      links.remove('user', olya, channel.links[0].id),
    ).rejects.toThrow('Link not found');
    const elsewhere = {
      resolveWorkspaceIdForUser: () => Promise.resolve('another-workspace'),
    } as never;
    const stranger = new TelegramAdvertiserChannelsService(
      db as never,
      elsewhere,
      pages as never,
    );
    for (const attempt of [
      stranger.remove('user', dima, channel.id),
      stranger.pages('user', dima),
      new TelegramAdvertiserLinksService(db as never, elsewhere).remove(
        'user',
        dima,
        channel.links[0].id,
      ),
    ])
      await expect(attempt).rejects.toThrow('Client not found');
    expect(await channels.list('user', dima)).toHaveLength(1);
  });

  it("keeps the client's own price per lead, set without any channel", async () => {
    const dima = await client();
    const none = { leadUnitPrice: null, leadCurrency: null };
    expect(await channels.clientLeadPrice('user', dima)).toEqual(none);
    expect(
      await channels.setClientLeadPrice('user', dima, '12.5', 'UAH'),
    ).toEqual({ leadUnitPrice: '12.5', leadCurrency: 'UAH' });
    for (const [price, currency] of [
      ['0', 'UAH'],
      ['5', null],
      [null, 'UAH'],
    ])
      await expect(
        channels.setClientLeadPrice('user', dima, price, currency),
      ).rejects.toThrow('positive price');
    expect(await channels.setClientLeadPrice('user', dima, null, null)).toEqual(
      none,
    );
    const stranger = new TelegramAdvertiserChannelsService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve('another-workspace'),
      } as never,
      pages as never,
    );
    await expect(
      stranger.setClientLeadPrice('user', dima, '1', 'UAH'),
    ).rejects.toThrow('Client not found');
    await expect(stranger.clientLeadPrice('user', dima)).rejects.toThrow(
      'Client not found',
    );
  });

  it("does not lose a client's price in a merge, and keeps the target's", async () => {
    const [source, empty, priced] = [
      await client(),
      await client(),
      await client(),
    ];
    await channels.setClientLeadPrice('user', source, '10', 'UAH');
    await merge(source, empty);
    expect(await channels.clientLeadPrice('user', empty)).toEqual({
      leadUnitPrice: '10',
      leadCurrency: 'UAH',
    });
    await channels.setClientLeadPrice('user', priced, '3', 'USD');
    await merge(empty, priced);
    expect(await channels.clientLeadPrice('user', priced)).toEqual({
      leadUnitPrice: '3',
      leadCurrency: 'USD',
    });
  });

  it('takes one own channel when two carry the same public name', async () => {
    const dima = await client();
    const first = await ownChannel('-100721');
    const second = await ownChannel('-100722');
    await db.telegramChannel.update({
      where: { id: second.id },
      data: { username: first.username },
    });
    const saved = await channels.create('user', dima, {
      url: `t.me/${first.username}`,
    });
    expect([first.id, second.id]).toContain(saved.telegramChannelId);
  });

  it('cuts a long name between characters, never inside an emoji', async () => {
    const dima = await client();
    const saved = await add(dima, `${'a'.repeat(159)}🍳tail`, 't.me/+Long');
    expect(saved.title).toBe(`${'a'.repeat(159)}🍳`);
  });

  const give = (
    channelId: string,
    sourceId: string,
    canManageInviteLinks: boolean,
    sourceType: 'BOT' | 'MTPROTO' = 'BOT',
  ) =>
    db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId,
        sourceType,
        role: 'ADMIN',
        canManageInviteLinks,
      },
    });
  const accessOf = async (advertiserId: string) =>
    (await channels.list('user', advertiserId))[0].access;
  const signedIn = () =>
    db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Account',
        username: 'our_admin',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
        status: 'connected',
        sessionEncrypted: 'x',
      },
    });

  it('has access to our own channel through a working source with the right to its links', async () => {
    const dima = await client();
    const invite = `https://t.me/+${randomUUID()}`;
    const own = await ownChannel('-100801', [invite]);
    const none = { state: 'none', through: [] };
    expect(await channels.create('user', dima, { url: invite })).toMatchObject({
      access: none,
    });
    const bot = await db.telegramBotIntegration.create({
      data: { workspaceId, label: 'Our bot' },
    });
    const right = await give(own.id, bot.id, false);
    // An administrator without the right to links gives us no links.
    expect(await accessOf(dima)).toEqual(none);
    await db.telegramChannelSourceAccess.update({
      where: { id: right.id },
      data: { canManageInviteLinks: true },
    });
    expect(await accessOf(dima)).toEqual({
      state: 'links',
      through: [{ kind: 'bot', name: 'Our bot' }],
    });
    // A bot that is switched off and an account signed out are no use.
    await db.telegramBotIntegration.update({
      where: { id: bot.id },
      data: { isActive: false },
    });
    expect(await accessOf(dima)).toEqual(none);
    const account = await signedIn();
    await give(own.id, account.id, true, 'MTPROTO');
    expect(await accessOf(dima)).toEqual({
      state: 'links',
      through: [{ kind: 'account', name: '@our_admin' }],
    });
    await db.telegramUserAccountIntegration.update({
      where: { id: account.id },
      data: { sessionEncrypted: null },
    });
    expect(await accessOf(dima)).toEqual(none);
  });

  const placement = async (
    telegramChatId: string,
    username: string | null,
    sources: { id: string; type: 'BOT' | 'MTPROTO'; links: boolean }[],
  ) => {
    for (const source of sources)
      await savePlacementChannels(db, {
        workspaceId,
        sourceId: source.id,
        sourceType: source.type,
        complete: false,
        checkedAt: new Date(),
        channels: [
          {
            id: telegramChatId,
            title: 'Placement',
            username,
            canManageInviteLinks: source.links,
          },
        ],
      });
  };

  it('does not take a closed channel of ours for the one behind an unknown invite', async () => {
    const dima = await client();
    await placement('100830', null, [
      { id: (await signedIn()).id, type: 'MTPROTO', links: true },
    ]);
    await add(dima, 'Closed', 't.me/+UnknownInvite');
    expect(await accessOf(dima)).toEqual({ state: 'unknown', through: [] });
    // Its known chat still tells it, and a known invite still tells one of ours.
    await db.telegramAdvertiserChannel.updateMany({
      where: { workspaceId, advertiserId: dima },
      data: { telegramChatId: '100830' },
    });
    expect(await accessOf(dima)).toMatchObject({ state: 'links' });
    const invite = `https://t.me/+${randomUUID()}`;
    const other = await client();
    await add(other, 'Ours', invite);
    const own = await ownChannel('-100829', [invite]);
    const [known] = await channels.list('user', other);
    expect(known).toMatchObject({
      telegramChannelId: own.id,
      access: { state: 'none' },
    });
    await db.telegramPlacementChannel.deleteMany({ where: { workspaceId } });
  });

  it("has access to a client's channel through our account or the system bot, without making it ours", async () => {
    const dima = await client();
    const username = `place_${randomUUID().slice(0, 8)}`;
    const saved = await add(dima, 'By hand', `t.me/${username}`);
    expect(saved).toMatchObject({
      access: { state: 'unknown', through: [] },
      telegramChannelId: null,
    });
    const account = await signedIn();
    await placement('100831', username.toUpperCase(), [
      { id: account.id, type: 'MTPROTO', links: false },
    ]);
    expect(await accessOf(dima)).toEqual({ state: 'none', through: [] });
    await placement('100831', username.toUpperCase(), [
      { id: account.id, type: 'MTPROTO', links: true },
      { id: 'system-bot-production', type: 'BOT', links: true },
    ]);
    const [channel] = await channels.list('user', dima);
    expect(channel).toMatchObject({
      title: 'By hand',
      telegramChannelId: null,
    });
    expect(channel.access).toEqual({
      state: 'links',
      through: [
        { kind: 'account', name: '@our_admin' },
        { kind: 'systemBot', name: null },
      ],
    });
  });

  it('recognises a placement channel by its known chat, and the same chat once it is ours', async () => {
    const dima = await client();
    const saved = await add(dima, 'By chat', `t.me/+${randomUUID()}`);
    await db.telegramAdvertiserChannel.update({
      where: { id: saved.id },
      data: { telegramChatId: '100841' },
    });
    await placement('100841', null, [
      { id: 'system-bot-production', type: 'BOT', links: true },
    ]);
    expect(await accessOf(dima)).toMatchObject({ state: 'links' });
    const own = await ownChannel('-100100841');
    expect(await channels.list('user', dima)).toMatchObject([
      { telegramChannelId: own.id, access: { state: 'none' } },
    ]);
  });

  it('recognises a channel saved before it became ours, by an invite or a public name', async () => {
    for (const kind of ['invite', 'username']) {
      const dima = await client();
      const invite = `t.me/+${randomUUID()}`;
      const username = `later_${randomUUID().slice(0, 8)}`;
      await add(
        dima,
        'By hand',
        kind === 'invite' ? invite : `t.me/${username}`,
      );
      const own = await ownChannel(`-10081${kind.length}`, [
        `https://${invite}`,
      ]);
      await db.telegramChannel.update({
        where: { id: own.id },
        data: { username: username.toUpperCase() },
      });
      expect(await channels.list('user', dima)).toMatchObject([
        {
          title: 'By hand',
          access: { state: 'none' },
          telegramChannelId: own.id,
          photoUrl: 'https://example.com/ours.png',
        },
      ]);
    }
  });

  it('does not guess when the links of one saved channel lead to two of ours', async () => {
    const dima = await client();
    const invites = [randomUUID(), randomUUID()].map((id) => `t.me/+${id}`);
    const saved = await add(dima, 'Mixed', invites[0]);
    await links.create('user', dima, { channelId: saved.id, url: invites[1] });
    await ownChannel('-100821', [`https://${invites[0]}`]);
    await ownChannel('-100822', [`https://${invites[1]}`]);
    expect(await channels.list('user', dima)).toMatchObject([
      { access: { state: 'unknown' }, telegramChannelId: null },
    ]);
  });

  it('does not choose between two own channels with the same invite', async () => {
    const dima = await client();
    const invite = `https://t.me/+${randomUUID()}`;
    await ownChannel('-100711', [invite]);
    const other = await ownChannel('-100712');
    await db.telegramChannel.update({
      where: { id: other.id },
      data: { inviteLink: invite },
    });
    await expect(
      channels.create('user', dima, { url: invite }),
    ).rejects.toMatchObject({ response: { code: 'CHANNEL_NAME_REQUIRED' } });
    expect(await add(dima, 'By hand', invite)).toMatchObject({
      telegramChannelId: null,
    });
  });

  it('makes one channel of links added at once to an own channel without a known chat', async () => {
    const dima = await client();
    const invites = Array.from({ length: 4 }, () => `t.me/+${randomUUID()}`);
    await ownChannel(
      null,
      invites.map((link) => `https://${link}`),
    );
    const saved = await Promise.all(
      invites.map((link) => channels.create('user', dima, { url: link })),
    );
    expect(new Set(saved.map((channel) => channel.id)).size).toBe(1);
    expect((await channels.list('user', dima))[0].links).toHaveLength(4);
  });
});
