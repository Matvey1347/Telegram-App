import { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';

const link = (url: string, extra = {}) => ({
  url,
  usage: 1,
  requested: 0,
  revoked: false,
  ...extra,
});
const list = (links: unknown[]) => ({
  scope: 'PARTIAL_ADMINS',
  expectedTotalLinks: null,
  admins: [],
  links,
  warnings: [],
});

/** One channel, a first administrator with the given read, and a second one. */
function setup(
  history: (params: {
    onInviteLinkLoaded: (...args: unknown[]) => Promise<void>;
  }) => Promise<unknown>,
  second: unknown[] | Error,
  failedWrites = 0,
) {
  const saved: Array<Record<string, unknown>> = [];
  const snapshots = jest.fn(async (_: { links: unknown[] }) => undefined);
  const dailyStats = jest.fn(async () => undefined);
  const finalize = jest.fn(async (p: Record<string, unknown>) => ({
    imported: p.importedCount, updated: p.updatedCount, scope: 'PARTIAL_ADMINS', warnings: [],
  }));
  const service = new TelegramChannelHistoricalSyncService(
    { telegramChannelDailyStats: { upsert: dailyStats } } as never,
    {
      getChannelHistorical: history,
      getAllChannelInviteLinks: async () => {
        if (second instanceof Error) throw second;
        return list(second);
      },
    } as never,
    {
      sourcesForChannel: async () =>
        ['first', 'second'].map((sourceId) => ({
          sourceId,
          role: 'ADMIN',
          sourceType: 'MTPROTO',
          permissions: { canManageInviteLinks: true },
        })),
      recordDataSource: async () => undefined,
    } as never,
    {
      workspace: async () => 'w',
      notifyInviteLinksProgress: async () => undefined,
      notifyDetailedTaskProgress: async () => undefined,
      createAudienceSnapshotSafely: async () => null,
      invalidateTelegramChannelReadCache: () => undefined,
    } as never,
    {
      connectedAccount: async (_w: string, _c: string, id: string) => ({ id }),
      mtprotoChannelReference: () => ({ telegramChatId: '1' }),
      accountCredentials: () => ({}),
      sourceDisplayName: () => 'account',
    } as never,
    { buildInviteAttributionMaps: async () => ({}) } as never,
    {
      loadTrackedCampaignLinks: async () => [],
      persistInviteLinkFromRemote: async ({
        link: row,
      }: {
        link: ReturnType<typeof link> & {
          usageObserved?: boolean;
          requestedObserved?: boolean;
        };
      }) => {
        if (failedWrites-- > 0) throw new Error('database is unavailable');
        saved.push(row);
        return {
          existing: { adCampaignId: null },
          upserted: { id: row.url, telegramChannelId: 'c', isRevoked: false },
          joinedObservation: row.usageObserved === false ? null : row.usage,
          requestedObservation:
            row.requestedObserved === false ? null : row.requested,
        };
      },
      finalizeInviteLinkSync: finalize,
    } as never,
    {} as never,
    { persistInviteLinkSnapshots: snapshots } as never,
    {
      findOne: async () => ({ telegramChatId: '1' }),
      syncCutoffMetadata: () => ({}),
    } as never,
  );
  const run = (syncPosts: boolean) =>
    service.syncHistorical('u', 'c', {
      telegramUserAccountId: 'first',
      syncInviteLinks: true,
      syncPosts,
    } as never);
  return { run, saved, snapshots, dailyStats, finalize };
}

describe('historical sync through several administrators', () => {
  it('passes the stopped initial account to later steps of a combined sync', async () => {
    const h = setup(async () => { throw new Error('Telegram invite-link read timed out'); }, [link('b')]);
    await expect(h.run(false)).resolves.toBeDefined();
    expect(h.finalize).toHaveBeenCalled();
    expect(h.finalize.mock.calls[0][0].stoppedAccountIds).toEqual(new Set(['first']));
  });
  it('saves counters a second administrator adds to an already written link', async () => {
    const own = link('a', { requestedObserved: false });
    const h = setup(
      async ({ onInviteLinkLoaded }) => {
        await onInviteLinkLoaded(own, 1, 1, []);
        return {
          inviteLinksDetailed: [own],
          inviteLinksScope: 'PARTIAL_ADMINS',
          inviteLinksUnavailable: false,
        };
      },
      [link('a', { requested: 7 })],
    );
    await expect(h.run(false)).resolves.toMatchObject({ updated: 1 });
    expect(h.saved).toHaveLength(2);
    expect(h.saved[1]).toMatchObject({ requested: 7, requestedObserved: true });
    expect(h.snapshots.mock.calls[0][0].links).toEqual([
      expect.objectContaining({ joinedCount: 1, requestedCount: 7 }),
    ]);
  });

  it('keeps the posts and reads links elsewhere when only the links failed', async () => {
    const h = setup(
      async () => ({
        inviteLinksUnavailable: true,
        inviteLinkWarnings: ['CHAT_ADMIN_REQUIRED'],
        dailyStats: [{ date: '2026-12-26' }],
      }),
      [link('b')],
    );
    await expect(h.run(true)).resolves.toMatchObject({
      inviteLinksUnavailable: false,
      postsUpdated: 1,
    });
    expect(h.saved).toEqual([expect.objectContaining({ url: 'b' })]);
  });

  it('saves links of the others before a failed combined read is reported', async () => {
    const h = setup(
      async () => {
        throw new Error('first account failed');
      },
      [link('b')],
    );
    await expect(h.run(true)).rejects.toThrow('first account failed');
    expect(h.saved).toEqual([expect.objectContaining({ url: 'b' })]);
    expect(h.snapshots).toHaveBeenCalledTimes(1);
    expect(h.dailyStats).not.toHaveBeenCalled();
  });

  it('still reports unavailable links when nobody could read them', async () => {
    const h = setup(
      async () => ({ inviteLinksUnavailable: true, inviteLinkWarnings: ['X'] }),
      new Error('no'),
    );
    await expect(h.run(true)).resolves.toMatchObject({
      inviteLinksUnavailable: true,
    });
    expect(h.saved).toEqual([]);
  });

  const readsTwoLinks = async ({
    onInviteLinkLoaded,
  }: {
    onInviteLinkLoaded: (...args: unknown[]) => Promise<void>;
  }) => {
    const own = [link('a'), link('b')];
    for (const [i, row] of own.entries())
      await onInviteLinkLoaded(row, i + 1, 2, []);
    return { inviteLinksDetailed: own, inviteLinksScope: 'PARTIAL_ADMINS' };
  };

  it('writes a link again when its first write failed', async () => {
    const h = setup(readsTwoLinks, [link('c')], 1);
    await expect(h.run(false)).resolves.toMatchObject({ updated: 3 });
    expect(h.saved.map(({ url }) => url).sort()).toEqual(['a', 'b', 'c']);
    expect(h.snapshots.mock.calls[0][0].links).toHaveLength(3);
  });

  it('fails instead of reporting success when a link cannot be written', async () => {
    const h = setup(readsTwoLinks, [link('c')], 99);
    await expect(h.run(false)).rejects.toThrow('database is unavailable');
    expect(h.snapshots).not.toHaveBeenCalled();
  });
});
