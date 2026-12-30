import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  assertClientLinks,
  moveClientLinks,
} from './telegram-advertiser-link-rules';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;
const placed = (...ids: Array<string | null>) =>
  ids.map((advertiserLinkId) => ({ advertiserLinkId }));

(url ? describe : describe.skip)('client links in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let service: TelegramAdvertiserLinksService;
  const now = new Date('2026-12-20T12:00:00Z');
  const client = async (owner = workspaceId) =>
    (
      await db.telegramAdvertiser.create({
        data: { workspaceId: owner, displayName: `client-${randomUUID()}` },
      })
    ).id;
  const add = (advertiserId: string, link: string, channelName = 'Chan') =>
    service.create('user', advertiserId, { url: link, channelName });
  async function place(
    linkId: string,
    status: string,
    scheduledAt: string,
    extra: { publishedAt?: string; saleStatus?: string } = {},
  ) {
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Client',
        settlementCurrency: 'USD',
        status: (extra.saleStatus ?? 'DRAFT') as never,
      },
    });
    await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        advertiserLinkId: linkId,
        status: status as never,
        scheduledAt: new Date(scheduledAt),
        publishedAt: extra.publishedAt ? new Date(extra.publishedAt) : null,
        timezone: 'Europe/Warsaw',
        pricingMode: 'FIXED',
        expectedViews: 0,
        recommendedPrice: 0,
        minimumPrice: 0,
        agreedPrice: 0,
        currency: 'USD',
      },
    });
  }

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
      await db.workspace.create({ data: { name: `links-${randomUUID()}` } })
    ).id;
    otherWorkspaceId = (
      await db.workspace.create({ data: { name: `links-${randomUUID()}` } })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'Our channel' },
      })
    ).id;
    service = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
    );
  });
  afterAll(async () => {
    for (const id of [workspaceId, otherWorkspaceId])
      if (id) await db.workspace.delete({ where: { id } });
    await db?.$disconnect();
  });

  it('uses the first channel link as primary and promotes the next when it is removed', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId, title: 'Regions' },
    });
    const first = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kyiv',
      url: 't.me/+primary-test-1',
    });
    const second = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kharkiv',
      url: 't.me/+primary-test-2',
    });
    const before = await service.list('user', advertiserId);
    expect(before.find((link) => link.id === first.id)).toMatchObject({
      isPrimary: true,
    });
    expect(before.find((link) => link.id === second.id)).toMatchObject({
      isPrimary: false,
    });
    await service.remove('user', advertiserId, first.id);
    const after = await service.list('user', advertiserId);
    expect(after.find((link) => link.id === second.id)).toMatchObject({
      isPrimary: true,
    });
  });

  it('lets the client choose another live link as primary', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId, title: 'Regions' },
    });
    const first = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kyiv',
      url: 't.me/+primary-choice-1',
    });
    const second = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kharkiv',
      url: 't.me/+primary-choice-2',
    });
    await service.setPrimary('user', advertiserId, second.id);
    const links = await service.list('user', advertiserId);
    expect(links.find((link) => link.id === first.id)).toMatchObject({
      isPrimary: false,
    });
    expect(links.find((link) => link.id === second.id)).toMatchObject({
      isPrimary: true,
    });
    await service.setArchived('user', advertiserId, second.id, true);
    const after = await service.list('user', advertiserId);
    expect(after.find((link) => link.id === first.id)).toMatchObject({
      isPrimary: true,
    });
  });

  it('keeps the replacement primary when an older link is restored', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId, title: 'Regions' },
    });
    const first = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kyiv',
      url: 't.me/+RestoreFirst1',
    });
    await service.setArchived('user', advertiserId, first.id, true);
    const second = await service.create('user', advertiserId, {
      channelId: channel.id,
      name: 'Kharkiv',
      url: 't.me/+RestoreSecond2',
    });
    await service.setArchived('user', advertiserId, first.id, false);
    const links = await service.list('user', advertiserId);
    expect(links.find((link) => link.id === first.id)).toMatchObject({
      isPrimary: false,
    });
    expect(links.find((link) => link.id === second.id)).toMatchObject({
      isPrimary: true,
    });
  });

  it('keeps one live primary when selection and archiving race', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId, title: 'Regions' },
    });
    const [first, second] = await Promise.all([
      service.create('user', advertiserId, {
        channelId: channel.id,
        url: 't.me/+ConcurrentA',
      }),
      service.create('user', advertiserId, {
        channelId: channel.id,
        url: 't.me/+ConcurrentB',
      }),
    ]);
    expect(
      (await service.list('user', advertiserId)).filter(
        (link) => link.isPrimary,
      ),
    ).toHaveLength(1);
    await Promise.allSettled([
      service.setPrimary('user', advertiserId, first.id),
      service.setArchived('user', advertiserId, first.id, true),
    ]);
    expect(await service.list('user', advertiserId)).toEqual([
      expect.objectContaining({ id: second.id, isPrimary: true }),
    ]);
  });

  it('keeps the chosen primary when merging into a channel without links', async () => {
    const source = await client();
    const target = await client();
    const from = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId: source,
        title: 'Source',
        telegramChatId: '-1008123',
      },
    });
    await service.create('user', source, {
      channelId: from.id,
      url: 't.me/+MergeFirst',
    });
    const chosen = await service.create('user', source, {
      channelId: from.id,
      name: 'Kyiv',
      url: 't.me/+MergeChosen',
    });
    await service.setPrimary('user', source, chosen.id);
    await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId: target,
        title: 'Target',
        telegramChatId: '-1008123',
      },
    });
    await db.$transaction((tx) =>
      moveClientLinks(tx, workspaceId, source, target),
    );
    const merged = await service.list('user', target);
    expect(merged.find((link) => link.id === chosen.id)).toMatchObject({
      isPrimary: true,
    });
  });

  it('does not save a regional link Telegram identifies as another channel', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Regions',
        telegramChatId: '44',
      },
    });
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {
        identify: () => Promise.resolve({ state: 'known', channelId: '45' }),
      } as never,
    );
    await expect(
      checked.createRegional('user', advertiserId, {
        channelId: channel.id,
        name: 'Kyiv',
        url: 't.me/+SyntheticHash1',
      }),
    ).resolves.toEqual({ state: 'mismatch' });
    expect(await service.list('user', advertiserId)).toEqual([]);
  });

  it('rejects a known workspace channel link without asking Telegram', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Regions',
        telegramChatId: '44',
      },
    });
    await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Known other',
        telegramChatId: '45',
        inviteLink: 'https://t.me/+KnownOther1',
      },
    });
    const identify = jest.fn();
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      { identify } as never,
    );
    await expect(
      checked.createRegional('user', advertiserId, {
        channelId: channel.id,
        name: 'Kyiv',
        url: 'https://t.me/+KnownOther1',
      }),
    ).resolves.toEqual({ state: 'mismatch' });
    expect(identify).not.toHaveBeenCalled();
  });

  it('does not save a regional link if the channel identity changes during verification', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Regions',
        telegramChatId: '44',
      },
    });
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {
        identify: async () => {
          await db.telegramAdvertiserChannel.update({
            where: { id: channel.id },
            data: { telegramChatId: '45' },
          });
          return { state: 'known', channelId: '44' };
        },
      } as never,
    );
    await expect(
      checked.createRegional('user', advertiserId, {
        channelId: channel.id,
        name: 'Kyiv',
        url: 't.me/+SyntheticHash3',
      }),
    ).rejects.toThrow();
    expect(await service.list('user', advertiserId)).toEqual([]);
  });

  it('resolves the existing channel link before checking another invite', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId, title: 'Regions' },
    });
    await service.create('user', advertiserId, {
      channelId: channel.id,
      url: 't.me/+OriginalHash1',
    });
    const identify = jest
      .fn()
      .mockResolvedValueOnce({ state: 'known', channelId: '44' })
      .mockResolvedValueOnce({ state: 'known', channelId: '45' });
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      { identify } as never,
    );
    await expect(
      checked.createRegional('user', advertiserId, {
        channelId: channel.id,
        name: 'Kyiv',
        url: 't.me/+SyntheticHash1',
      }),
    ).resolves.toEqual({ state: 'mismatch' });
    expect(identify).toHaveBeenCalledTimes(2);
  });

  it('pauses without saving on flood and labels an uncheckable link', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Regions',
        telegramChatId: '44',
      },
    });
    const identify = jest
      .fn()
      .mockResolvedValueOnce({ state: 'flood', retryAfterSeconds: 30 })
      .mockResolvedValueOnce({ state: 'unknown' });
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      { identify } as never,
    );
    const input = {
      channelId: channel.id,
      name: 'Kyiv',
      url: 't.me/+SyntheticHash2',
    };
    await expect(
      checked.createRegional('user', advertiserId, input),
    ).resolves.toEqual({ state: 'flood', retryAfterSeconds: 30 });
    expect(await service.list('user', advertiserId)).toEqual([]);
    await expect(
      checked.createRegional('user', advertiserId, input),
    ).resolves.toMatchObject({ state: 'added', verification: 'unknown' });
    expect(await service.list('user', advertiserId)).toEqual([
      expect.objectContaining({ verification: 'unknown' }),
    ]);
  });

  it('marks a previously checked link as unchecked when the chosen channel changes', async () => {
    const advertiserId = await client();
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Regions',
        telegramChatId: '44',
      },
    });
    const context = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const checked = new TelegramAdvertiserLinksService(
      db as never,
      context as never,
      {
        identify: () => Promise.resolve({ state: 'known', channelId: '44' }),
      } as never,
    );
    await checked.createRegional('user', advertiserId, {
      channelId: channel.id,
      name: 'Kyiv',
      url: 't.me/+SyntheticHash4',
    });
    const channels = new TelegramAdvertiserChannelsService(
      db as never,
      context as never,
      { read: () => Promise.resolve(null) } as never,
    );
    await channels.setChat('user', advertiserId, channel.id, '45');
    expect(await service.list('user', advertiserId)).toEqual([
      expect.objectContaining({ verification: 'unknown' }),
    ]);
  });

  it('finds links on the Telegram peer card only for this sale and workspace', async () => {
    const buyer = await client(),
      peer = await client(),
      foreign = await client(otherWorkspaceId);
    await db.telegramAdvertiserContact.create({
      data: {
        workspaceId,
        advertiserId: buyer,
        type: 'TELEGRAM_USERNAME',
        value: '@Buyer245',
        normalizedValue: 'buyer245',
      },
    });
    for (const [contactId, space] of [
      [peer, workspaceId],
      [foreign, otherWorkspaceId],
    ])
      await db.telegramCrmPeer.create({
        data: {
          workspaceId: space,
          contactId,
          telegramUserId: '245',
          username: 'Buyer245',
        },
      });
    const saved = await add(peer, 't.me/+FromChannel');
    await add(await client(), 't.me/+SomeoneElse');
    expect(await service.list('user', buyer)).toEqual([]);
    expect(await service.list('user', buyer, now, false, {})).toEqual([saved]);
    expect(
      await service.list('user', buyer, now, false, {
        ownerMemberId: 'another',
      }),
    ).toEqual([]);
    await assertClientLinks(db, workspaceId, buyer, placed(saved.id));
    await expect(
      assertClientLinks(db, workspaceId, buyer, placed(saved.id), () =>
        Promise.resolve('another'),
      ),
    ).rejects.toThrow();
    await db.telegramAdvertiserContact.updateMany({
      where: { advertiserId: buyer },
      data: { identityState: 'RELEASED' },
    });
    await expect(
      assertClientLinks(db, workspaceId, buyer, placed(saved.id)),
    ).rejects.toThrow();
  });

  it('keeps one link per client however it is written, also in a race', async () => {
    const dima = await client();
    const first = await add(dima, 'https://t.me/+AbC123', ' Новости Димы ');
    expect(first).toMatchObject({
      channelName: 'Новости Димы',
      url: 'https://t.me/+AbC123',
      lastUsedAt: null,
      plannedAt: null,
    });
    await expect(add(dima, 't.me/joinchat/AbC123')).rejects.toThrow(
      'This client already has this link',
    );
    const race = await Promise.allSettled([
      add(dima, '@warsaw_news'),
      add(dima, 'https://t.me/Warsaw_News/'),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      await db.telegramAdvertiserLink.count({ where: { advertiserId: dima } }),
    ).toBe(2);
    // Another client may have the same link.
    await expect(add(await client(), 't.me/+AbC123')).resolves.toBeDefined();
  });

  it('refuses text that is not a link and an empty channel name', async () => {
    const dima = await client();
    await expect(add(dima, 'канал Димы')).rejects.toThrow('not a link');
    await expect(add(dima, 't.me/ok_channel', '   ')).rejects.toThrow(
      'Channel name is required',
    );
  });

  it('archives without losing history and brings an archived link back on re-adding', async () => {
    const dima = await client();
    const link = await add(dima, 't.me/history_channel');
    await place(link.id, 'PUBLISHED', '2026-12-10T10:00:00Z', {
      publishedAt: '2026-12-10T10:01:00Z',
    });
    await service.setArchived('user', dima, link.id, true);
    expect(await service.list('user', dima, now)).toEqual([]);
    const [archived] = await service.list('user', dima, now, true);
    expect(archived.lastUsedAt).toBe('2026-12-10T10:01:00.000Z');
    const back = await add(dima, 'https://t.me/History_Channel', 'Renamed');
    expect(back).toMatchObject({
      id: link.id,
      channelName: 'Renamed',
      archivedAt: null,
      lastUsedAt: '2026-12-10T10:01:00.000Z',
    });
  });

  it('counts only placements that went out, and shows the waiting one apart', async () => {
    const dima = await client();
    const link = await add(dima, 't.me/counted_channel');
    await place(link.id, 'COMPLETED', '2026-12-05T10:00:00Z');
    await place(link.id, 'PUBLISHED', '2026-12-12T10:00:00Z', {
      publishedAt: '2026-12-12T10:05:00Z',
    });
    await place(link.id, 'CANCELLED', '2026-12-18T10:00:00Z');
    await place(link.id, 'MISSED', '2026-12-18T11:00:00Z');
    await place(link.id, 'RESERVED', '2026-12-19T10:00:00Z'); // overdue, never went out
    await place(link.id, 'SCHEDULED', '2026-12-27T10:00:00Z');
    await place(link.id, 'RESERVED', '2026-12-25T10:00:00Z');
    await place(link.id, 'RESERVED', '2026-12-22T10:00:00Z', {
      saleStatus: 'CANCELLED',
    });
    const [row] = await service.list('user', dima, now);
    expect(row.lastUsedAt).toBe('2026-12-12T10:05:00.000Z');
    expect(row.plannedAt).toBe('2026-12-25T10:00:00.000Z');
  });

  it('puts never used links first, then the longest unused', async () => {
    const dima = await client();
    const recent = await add(dima, 't.me/recent_one', 'Recent');
    const old = await add(dima, 't.me/old_one', 'Old');
    const planned = await add(dima, 't.me/planned_one', 'Planned');
    await add(dima, 't.me/fresh_one', 'Never');
    await place(recent.id, 'PUBLISHED', '2026-12-15T10:00:00Z');
    await place(old.id, 'PUBLISHED', '2026-11-01T10:00:00Z');
    await place(planned.id, 'SCHEDULED', '2026-12-26T10:00:00Z');
    expect(
      (await service.list('user', dima, now)).map((l) => l.channelName),
    ).toEqual(['Never', 'Old', 'Recent', 'Planned']);
  });

  it('edits a link and keeps it unique', async () => {
    const dima = await client();
    const one = await add(dima, 't.me/edit_one');
    const two = await add(dima, 't.me/edit_two');
    await expect(
      service.update('user', dima, two.id, { url: '@Edit_One' }),
    ).rejects.toThrow('This client already has this link');
    const edited = await service.update('user', dima, one.id, {
      channelName: 'New name',
      addedOn: '2026-12-01',
    });
    expect(edited).toMatchObject({
      channelName: 'New name',
      addedOn: '2026-12-01',
      url: 't.me/edit_one',
    });
  });

  it("never touches another client's or another workspace's link", async () => {
    const dima = await client();
    const olya = await client();
    const link = await add(dima, 't.me/private_link');
    await expect(
      service.update('user', olya, link.id, { channelName: 'x' }),
    ).rejects.toThrow('Link not found');
    await expect(
      service.setArchived('user', olya, link.id, true),
    ).rejects.toThrow('Link not found');
    const foreign = await client(otherWorkspaceId);
    await expect(add(foreign, 't.me/foreign_link')).rejects.toThrow(
      'Client not found',
    );
    await expect(
      assertClientLinks(db, workspaceId, olya, placed(link.id)),
    ).rejects.toThrow('does not belong to this client');
    await expect(
      assertClientLinks(db, workspaceId, null, placed(link.id)),
    ).rejects.toThrow('does not belong to this client');
    await expect(
      assertClientLinks(db, workspaceId, dima, placed(link.id, link.id, null)),
    ).resolves.toBeUndefined();
    await service.setArchived('user', dima, link.id, true);
    await expect(
      assertClientLinks(db, workspaceId, dima, placed(link.id)),
    ).rejects.toThrow('does not belong to this client');
  });

  it('carries links and their history over when two clients are merged', async () => {
    const source = await client();
    const target = await client();
    const shared = await add(source, 't.me/both_channel');
    const own = await add(source, 't.me/only_source');
    const kept = await add(target, 't.me/Both_Channel');
    await place(shared.id, 'PUBLISHED', '2026-12-09T10:00:00Z');
    await db.$transaction((tx) =>
      moveClientLinks(tx, workspaceId, source, target),
    );
    const rows = await service.list('user', target, now);
    expect(rows.map((row) => row.id).sort()).toEqual([kept.id, own.id].sort());
    expect(rows.find((row) => row.id === kept.id)?.lastUsedAt).toBe(
      '2026-12-09T10:00:00.000Z',
    );
  });

  it('keeps the merged link live when either client still had it live', async () => {
    const source = await client();
    const target = await client();
    await add(source, 't.me/live_at_source');
    const old = await add(target, 't.me/live_at_source');
    await service.setArchived('user', target, old.id, true);
    await db.$transaction((tx) =>
      moveClientLinks(tx, workspaceId, source, target),
    );
    expect(await service.list('user', target, now)).toEqual([
      expect.objectContaining({ id: old.id }),
    ]);
  });
});
