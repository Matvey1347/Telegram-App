import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import {
  saveRegionalGrid,
  setRegionalGridPrimary,
} from './regional-grid-store';
import { RegionalGridDraftService } from './regional-grid-draft.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? describe : describe.skip)('regional grid persistence', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let advertiserId: string;

  beforeAll(async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !(
        /^\/e2e_[a-z0-9_]+$/.test(target.pathname) ||
        (process.env.CI === 'true' && target.pathname === '/telegram_system_qa_ci')
      )
    )
      throw new Error('A disposable localhost test database is required');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    workspaceId = (
      await db.workspace.create({ data: { name: `grid-${randomUUID()}` } })
    ).id;
    advertiserId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'client' },
      })
    ).id;
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  it('reuses an existing channel, creates the other and keeps them in one separate grid', async () => {
    const existing = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId,
        title: 'Репортёр Київ',
        telegramChatId: '44',
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId, userId: 'user' },
      [
        {
          title: 'Репортёр Київ',
          region: 'Київ',
          url: 'https://t.me/kyiv_channel',
          telegramChatId: '44',
          verificationStatus: 'match',
        },
        {
          title: 'Репортёр Суми',
          region: 'Суми',
          url: 'https://t.me/sumy_channel',
          telegramChatId: '45',
          verificationStatus: 'unknown',
        },
      ],
      0,
    );
    expect(grid.entries).toHaveLength(2);
    expect(grid.entries[0]).toMatchObject({
      channelId: existing.id,
      region: 'Київ',
      isPrimary: true,
    });
    expect(grid.entries[1]).toMatchObject({
      region: 'Суми',
      isPrimary: false,
      verificationStatus: 'unknown',
    });
    expect(grid.entries[1].channelId).not.toBe(existing.id);
    expect(
      await db.telegramAdvertiserChannel.count({
        where: { workspaceId, advertiserId },
      }),
    ).toBe(2);
    const changed = await setRegionalGridPrimary(
      db,
      { workspaceId, advertiserId },
      grid.id,
      grid.entries[1].channelId,
    );
    expect(changed.entries.map((entry) => entry.isPrimary)).toEqual([
      false,
      true,
    ]);
  });

  it('rolls back the entire batch if two entries resolve to the same channel', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'other client' },
      })
    ).id;
    await expect(
      saveRegionalGrid(
        db,
        { workspaceId, advertiserId: clientId, userId: 'user' },
        [
          {
            title: 'Київ',
            region: 'Київ',
            url: 'https://t.me/one_channel',
            telegramChatId: '77',
            verificationStatus: 'match',
          },
          {
            title: 'Київ',
            region: 'Київ',
            url: 'https://t.me/two_channel',
            telegramChatId: '77',
            verificationStatus: 'match',
          },
        ],
        0,
      ),
    ).rejects.toThrow('A channel appears twice');
    expect(
      await db.telegramAdvertiserChannel.count({
        where: { workspaceId, advertiserId: clientId },
      }),
    ).toBe(0);
    expect(
      await db.telegramAdvertiserRegionalGrid.count({
        where: { workspaceId, advertiserId: clientId },
      }),
    ).toBe(0);
  });

  it('puts a previously saved channel and link in the new grid without duplicates', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'saved client' },
      })
    ).id;
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId: clientId,
        title: 'Київ',
        telegramChatId: '81',
      },
    });
    const link = await db.telegramAdvertiserLink.create({
      data: {
        workspaceId,
        advertiserId: clientId,
        advertiserChannelId: channel.id,
        channelName: 'Київ',
        url: 'https://t.me/kyiv_saved',
        normalizedUrl: 't.me/kyiv_saved',
        addedOn: new Date('2026-01-01'),
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Київ',
          region: 'Київ',
          url: 'https://t.me/kyiv_saved',
          telegramChatId: '81',
          verificationStatus: 'match',
        },
      ],
      0,
    );
    expect(grid.entries[0]).toMatchObject({
      channelId: channel.id,
      linkId: link.id,
    });
    expect(
      await db.telegramAdvertiserLink.count({
        where: { workspaceId, advertiserId: clientId },
      }),
    ).toBe(1);
  });

  it('reuses the channel behind a saved link even if its display name changed', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'renamed client' },
      })
    ).id;
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId: clientId, title: 'Старое название' },
    });
    const link = await db.telegramAdvertiserLink.create({
      data: {
        workspaceId,
        advertiserId: clientId,
        advertiserChannelId: channel.id,
        channelName: 'Старое название',
        url: 'https://t.me/renamed_saved',
        normalizedUrl: 't.me/renamed_saved',
        addedOn: new Date('2026-01-01'),
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Новое название',
          region: 'Київ',
          url: 'https://t.me/renamed_saved',
          telegramChatId: null,
          verificationStatus: 'unknown',
        },
      ],
      0,
    );
    expect(grid.entries[0]).toMatchObject({
      channelId: channel.id,
      linkId: link.id,
    });
  });

  it('moves an older unassigned link into its channel without losing its original date', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'legacy client' },
      })
    ).id;
    const saved = await db.telegramAdvertiserLink.create({
      data: {
        workspaceId,
        advertiserId: clientId,
        channelName: 'Київ',
        url: 'https://t.me/legacy_region',
        normalizedUrl: 't.me/legacy_region',
        addedOn: new Date('2026-01-01'),
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Київ',
          region: 'Київ',
          url: 'https://t.me/legacy_region',
          telegramChatId: null,
          verificationStatus: 'unknown',
        },
      ],
      0,
    );
    expect(grid.entries[0].linkId).toBe(saved.id);
    const after = await db.telegramAdvertiserLink.findUniqueOrThrow({
      where: { id: saved.id },
    });
    expect(after.advertiserChannelId).toBe(grid.entries[0].channelId);
    expect(after.addedOn.toISOString().slice(0, 10)).toBe('2026-01-01');
  });

  it('records a newly discovered identity on the reused client channel', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'identified client' },
      })
    ).id;
    const channel = await db.telegramAdvertiserChannel.create({
      data: { workspaceId, advertiserId: clientId, title: 'Київ' },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Київ',
          region: 'Київ',
          url: 'https://t.me/kyiv_identified',
          telegramChatId: '93',
          verificationStatus: 'match',
        },
      ],
      0,
    );
    expect(grid.entries[0].channelId).toBe(channel.id);
    expect(
      (
        await db.telegramAdvertiserChannel.findUniqueOrThrow({
          where: { id: channel.id },
        })
      ).telegramChatId,
    ).toBe('93');
  });

  it('does not duplicate a channel when two grids are saved concurrently', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'concurrent client' },
      })
    ).id;
    const input = (url: string) => [
      {
        title: 'Київ',
        region: 'Київ',
        url,
        telegramChatId: '95',
        verificationStatus: 'match' as const,
      },
    ];
    const [first, second] = await Promise.all([
      saveRegionalGrid(
        db,
        { workspaceId, advertiserId: clientId, userId: 'user' },
        input('https://t.me/kyiv_race_1'),
        0,
      ),
      saveRegionalGrid(
        db,
        { workspaceId, advertiserId: clientId, userId: 'user' },
        input('https://t.me/kyiv_race_2'),
        0,
      ),
    ]);
    expect(first.entries[0].channelId).toBe(second.entries[0].channelId);
    expect(
      await db.telegramAdvertiserChannel.count({
        where: { workspaceId, advertiserId: clientId },
      }),
    ).toBe(1);
  });

  it('connects a workspace-owned channel to its existing Telegram channel', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'own client' },
      })
    ).id;
    const own = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Наш Київ',
        username: `regional_${randomUUID().slice(0, 8)}`,
        telegramChatId: '-100701',
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Наш Київ',
          region: 'Київ',
          url: `https://t.me/${own.username}`,
          telegramChatId: '701',
          verificationStatus: 'match',
        },
      ],
      0,
    );
    const channel = await db.telegramAdvertiserChannel.findUniqueOrThrow({
      where: { id: grid.entries[0].channelId },
    });
    expect(channel.telegramChannelId).toBe(own.id);
  });

  it('restores a matching archived client channel rather than creating a duplicate', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'archived client' },
      })
    ).id;
    const channel = await db.telegramAdvertiserChannel.create({
      data: {
        workspaceId,
        advertiserId: clientId,
        title: 'Київ',
        telegramChatId: '94',
        archivedAt: new Date(),
      },
    });
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Київ',
          region: 'Київ',
          url: 'https://t.me/kyiv_restored',
          telegramChatId: '94',
          verificationStatus: 'match',
        },
      ],
      0,
    );
    expect(grid.entries[0].channelId).toBe(channel.id);
    expect(
      (
        await db.telegramAdvertiserChannel.findUniqueOrThrow({
          where: { id: channel.id },
        })
      ).archivedAt,
    ).toBeNull();
  });

  it('uses the next live channel if the primary channel is archived', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'archive client' },
      })
    ).id;
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      [
        {
          title: 'Київ',
          region: 'Київ',
          url: 'https://t.me/kyiv_archive',
          telegramChatId: '91',
          verificationStatus: 'match',
        },
        {
          title: 'Суми',
          region: 'Суми',
          url: 'https://t.me/sumy_archive',
          telegramChatId: '92',
          verificationStatus: 'match',
        },
      ],
      0,
    );
    await db.telegramAdvertiserChannel.update({
      where: { id: grid.entries[0].channelId },
      data: { archivedAt: new Date() },
    });
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      {} as never,
    );
    const [listed] = await drafts.list('user', clientId);
    expect(listed.entries.map((entry) => entry.isPrimary)).toEqual([
      false,
      true,
    ]);
  });

  it('saves only entries that the server inspected, keeping an unknown result visible', async () => {
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const preview = {
      inspect: jest
        .fn()
        .mockResolvedValue({ state: 'unknown', title: 'Репортёр Київ' }),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      preview as never,
    );
    const draft = await drafts.create('user', advertiserId);
    const inspected = await drafts.inspect('user', advertiserId, draft.id, {
      url: 'https://t.me/kyiv_news',
      title: '',
    });
    expect(inspected).toMatchObject({
      state: 'unknown',
      title: 'Репортёр Київ',
    });
    if (!('entryId' in inspected)) throw new Error('Expected inspected entry');
    const grid = await drafts.finalize(
      'user',
      advertiserId,
      draft.id,
      [{ entryId: inspected.entryId, title: 'Репортёр Київ', region: 'Київ' }],
      0,
    );
    expect(grid.entries[0]).toMatchObject({
      region: 'Київ',
      verificationStatus: 'unknown',
      isPrimary: true,
    });
    expect(
      await db.telegramAdvertiserRegionalDraft.count({
        where: { id: draft.id },
      }),
    ).toBe(0);
  });

  it('refuses mismatched titles and forged draft entries', async () => {
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const preview = {
      inspect: jest.fn().mockResolvedValue({
        state: 'known',
        channelId: '51',
        title: 'Репортёр Суми',
      }),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      preview as never,
    );
    const draft = await drafts.create('user', advertiserId);
    const mismatch = await drafts.inspect('user', advertiserId, draft.id, {
      url: 'https://t.me/sumy_news',
      title: 'Репортёр Київ',
    });
    expect(mismatch).toMatchObject({ state: 'mismatch' });
    await expect(
      drafts.finalize(
        'user',
        advertiserId,
        draft.id,
        [{ entryId: 'invented', title: 'Репортёр Київ', region: 'Київ' }],
        0,
      ),
    ).rejects.toThrow('Channel was not inspected');
    const inspected = await drafts.inspect('user', advertiserId, draft.id, {
      url: 'https://t.me/sumy_news',
      title: '',
    });
    if (!('entryId' in inspected)) throw new Error('Expected inspected entry');
    await expect(
      drafts.finalize(
        'user',
        advertiserId,
        draft.id,
        [
          {
            entryId: inspected.entryId,
            title: 'Репортёр Київ',
            region: 'Київ',
          },
        ],
        0,
      ),
    ).rejects.toThrow('Channel name differs from Telegram');
  });

  it('does not keep a previous verification after Telegram reports the link invalid', async () => {
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const preview = {
      inspect: jest
        .fn()
        .mockResolvedValueOnce({
          state: 'known',
          channelId: '51',
          title: 'Суми',
        })
        .mockResolvedValueOnce({ state: 'invalid' }),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      preview as never,
    );
    const draft = await drafts.create('user', advertiserId);
    const first = await drafts.inspect('user', advertiserId, draft.id, {
      url: 'https://t.me/invalidated',
      title: 'Суми',
    });
    if (!('entryId' in first)) throw new Error('Expected inspected entry');
    expect(
      await drafts.inspect('user', advertiserId, draft.id, {
        url: 'https://t.me/invalidated',
        title: 'Суми',
      }),
    ).toMatchObject({ state: 'invalid' });
    await expect(
      drafts.finalize(
        'user',
        advertiserId,
        draft.id,
        [{ entryId: first.entryId, title: 'Суми', region: 'Суми' }],
        0,
      ),
    ).rejects.toThrow('Channel was not inspected');
  });

  it('does not restore stale results when two inspections of the same link overlap', async () => {
    let finish!: (value: {
      state: 'known';
      channelId: string;
      title: string;
    }) => void;
    let markStarted!: () => void;
    const pending = new Promise<{
      state: 'known';
      channelId: string;
      title: string;
    }>((resolve) => {
      finish = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const preview = {
      inspect: jest
        .fn()
        .mockImplementationOnce(() => {
          markStarted();
          return pending;
        })
        .mockResolvedValueOnce({ state: 'invalid' }),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      preview as never,
    );
    const draft = await drafts.create('user', advertiserId);
    const input = { url: 'https://t.me/overlap_news', title: 'Суми' };
    const first = drafts.inspect('user', advertiserId, draft.id, input);
    await started;
    expect(
      await drafts.inspect('user', advertiserId, draft.id, input),
    ).toMatchObject({ state: 'invalid' });
    finish({ state: 'known', channelId: '51', title: 'Суми' });
    expect(await first).toMatchObject({ state: 'wait' });
    expect(
      await db.telegramAdvertiserRegionalDraftEntry.count({
        where: { draftId: draft.id },
      }),
    ).toBe(0);
  });

  it('keeps the draft available until a long Telegram FloodWait has passed', async () => {
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const preview = {
      inspect: jest
        .fn()
        .mockResolvedValue({ state: 'flood', retryAfterSeconds: 90000 }),
    };
    const drafts = new RegionalGridDraftService(
      db as never,
      workspace as never,
      preview as never,
    );
    const draft = await drafts.create('user', advertiserId);
    await drafts.inspect('user', advertiserId, draft.id, {
      url: 'https://t.me/slow_region',
      title: '',
    });
    const saved = await db.telegramAdvertiserRegionalDraft.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(saved.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 90000 * 1000,
    );
  });

  it('saves a batch of 100 distinct regional channels together', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'large client' },
      })
    ).id;
    const items = Array.from({ length: 100 }, (_, index) => ({
      title: `Канал ${index}`,
      region: `Регион ${index}`,
      url: `https://t.me/region_${index}`,
      telegramChatId: String(1000 + index),
      verificationStatus: 'match' as const,
    }));
    const grid = await saveRegionalGrid(
      db,
      { workspaceId, advertiserId: clientId, userId: 'user' },
      items,
      0,
    );
    expect(grid.entries).toHaveLength(100);
    expect(grid.entries.filter((entry) => entry.isPrimary)).toHaveLength(1);
  }, 20000);

  it('does not perform per-link reads for a new batch of 100 channels', async () => {
    const clientId = (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'query client' },
      })
    ).id;
    const counted = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
      log: [{ emit: 'event', level: 'query' }],
    });
    let queries = 0;
    counted.$on('query', () => {
      queries += 1;
    });
    try {
      const items = Array.from({ length: 100 }, (_, index) => ({
        title: `Новий ${index}`,
        region: `Регион ${index}`,
        url: `https://t.me/query_${index}`,
        telegramChatId: String(2000 + index),
        verificationStatus: 'match' as const,
      }));
      await saveRegionalGrid(
        counted,
        { workspaceId, advertiserId: clientId, userId: 'user' },
        items,
        0,
      );
      expect(queries).toBeLessThanOrEqual(140);
    } finally {
      await counted.$disconnect();
    }
  }, 20000);
});
