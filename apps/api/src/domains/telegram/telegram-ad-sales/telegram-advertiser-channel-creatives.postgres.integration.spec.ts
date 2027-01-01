import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { renameLeadType } from '../../growth/promos/promo-lead-catalog';
import { TelegramAdvertiserChannelCreativesService } from './telegram-advertiser-channel-creatives.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? describe : describe.skip)('creatives of a client channel', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channels: TelegramAdvertiserChannelsService;
  let creatives: TelegramAdvertiserChannelCreativesService;
  const now = new Date('2027-01-10T12:00:00.000Z');
  const workspace = async () =>
    (await db.workspace.create({ data: { name: `types-${randomUUID()}` } })).id;
  const client = async () =>
    (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: `client-${randomUUID()}` },
      })
    ).id;
  const promo = async (title: string, leadTypes: string[] = []) =>
    (
      await db.promo.create({
        data: { workspaceId, title, text: title, isLeads: true, leadTypes },
      })
    ).id;
  const place = async (
    advertiserId: string,
    advertiserLinkId: string,
    promoId: string,
    day: string,
    status: 'PUBLISHED' | 'SCHEDULED' | 'CANCELLED',
  ) => {
    const own = await db.telegramChannel.create({
      data: { workspaceId, title: `own-${randomUUID()}` },
    });
    const at = new Date(`${day}T09:00:00.000Z`);
    await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserId,
        advertiserName: 'Synthetic client',
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
        placements: {
          create: {
            workspaceId,
            telegramChannelId: own.id,
            advertiserLinkId,
            promoId,
            status,
            scheduledAt: at,
            publishedAt: status === 'PUBLISHED' ? at : null,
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
    });
  };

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
    workspaceId = await workspace();
    otherWorkspaceId = await workspace();
    const workspaces = {
      resolveWorkspaceIdForUser: (user: string) =>
        Promise.resolve(user === 'stranger' ? otherWorkspaceId : workspaceId),
    } as never;
    channels = new TelegramAdvertiserChannelsService(db as never, workspaces, {
      read: jest.fn().mockResolvedValue(null),
    } as never);
    creatives = new TelegramAdvertiserChannelCreativesService(
      db as never,
      workspaces,
    );
  });
  afterAll(async () => {
    for (const id of [workspaceId, otherWorkspaceId])
      if (id) await db.workspace.delete({ where: { id } });
    await db?.$disconnect();
  });

  const add = (advertiserId: string, title: string) =>
    channels.create('user', advertiserId, { title, url: `t.me/+${title}` });
  const read = (advertiserId: string, id: string) =>
    creatives.read('user', advertiserId, id, now);

  it('says when each creative was on any link of this channel, and never mixes in another channel', async () => {
    const dima = await client();
    const sales = await add(dima, 'Sales');
    const other = await add(dima, 'Other');
    const [a, b, c, d] = await Promise.all(
      ['a', 'b', 'c', 'd'].map((t) => promo(t)),
    );
    const [link] = sales.links;
    await place(dima, link.id, a, '2026-12-20', 'PUBLISHED');
    await place(dima, link.id, a, '2027-01-05', 'PUBLISHED');
    await place(dima, link.id, b, '2027-01-20', 'SCHEDULED');
    await place(dima, link.id, c, '2027-01-21', 'CANCELLED');
    await place(dima, other.links[0].id, d, '2027-01-04', 'PUBLISHED');
    const { promoType, used } = await read(dima, sales.id);
    expect(promoType).toBeNull();
    expect(used.sort((x) => (x.promoId === a ? -1 : 1))).toEqual([
      { promoId: a, lastUsedAt: '2027-01-05T09:00:00.000Z', plannedAt: null },
      { promoId: b, lastUsedAt: null, plannedAt: '2027-01-20T09:00:00.000Z' },
    ]);
  });

  it('keeps the type through a rename, shows it with the channel and takes it back', async () => {
    const dima = await client();
    const channel = await add(dima, 'Discounts');
    expect(channel.promoType).toBeNull();
    // The type lives only on a creative: nobody has opened the catalog yet.
    await promo('Sale', ['Скидки']);
    const set = await creatives.setType('user', dima, channel.id, ' скидки ');
    expect(set.promoType).toBe('Скидки');
    await db.$transaction((tx) =>
      renameLeadType(tx, workspaceId, { name: 'Скидки', newName: 'Акции' }),
    );
    expect((await read(dima, channel.id)).promoType).toBe('Акции');
    expect(await channels.list('user', dima)).toEqual([
      expect.objectContaining({ id: channel.id, promoType: 'Акции' }),
    ]);
    await creatives.setType('user', dima, channel.id, null);
    expect((await read(dima, channel.id)).promoType).toBeNull();
  });

  it('does not open or change a channel of another client or workspace', async () => {
    const [dima, oleg] = [await client(), await client()];
    const channel = await add(dima, 'Private');
    await expect(read(oleg, channel.id)).rejects.toThrow('Channel not found');
    await expect(
      creatives.setType('stranger', dima, channel.id, 'Чужой'),
    ).rejects.toThrow('Channel not found');
    expect(
      await db.promoLeadType.count({
        where: { workspaceId: otherWorkspaceId },
      }),
    ).toBe(0);
  });
});
