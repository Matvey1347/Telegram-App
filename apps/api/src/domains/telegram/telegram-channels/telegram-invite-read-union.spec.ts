import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import {
  addLinksOfOtherAdmins,
  mergeInviteObservation,
} from './telegram-invite-read-union';

const link = (url: string, requested = 1, extra = {}) =>
  ({ url, usage: 2, requested, revoked: false, ...extra }) as never;
const remote = (links: never[], extra = {}) =>
  ({
    scope: 'PARTIAL_ADMINS',
    expectedTotalLinks: null,
    admins: [],
    links,
    warnings: [],
    ...extra,
  }) as never as Parameters<typeof addLinksOfOtherAdmins>[1]['remote'];

function setup(reads: Record<string, unknown>, roles: Record<string, string>) {
  const getAllChannelInviteLinks = jest.fn(async (input: { id: string }) => {
    const answer = reads[input.id];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return {
    getAllChannelInviteLinks,
    deps: {
      sources: {
        sourcesForChannel: async () =>
          Object.entries(roles).map(([sourceId, role]) => ({
            sourceId,
            role,
            sourceType: 'MTPROTO',
            mtprotoPublishingEnabled: true,
            permissions: { canManageInviteLinks: true },
          })),
      },
      access: {
        connectedAccount: async (_w: string, _c: string, id: string) => ({ id }),
        accountCredentials: (account: unknown) => account,
      },
      telegram: { getAllChannelInviteLinks },
    } as never as Parameters<typeof addLinksOfOtherAdmins>[0],
  };
}
const input = {
  workspaceId: 'w',
  channelId: 'c',
  accountId: 'first',
  channel: {},
  createdFrom: null,
};

describe('invite links of every connected administrator', () => {
  it('combines the links of all administrators when no owner is connected', async () => {
    const { deps } = setup(
      {
        second: remote([link('a'), link('b')]),
        broken: new Error('CHANNEL_PRIVATE'),
        third: remote([link('c')]),
      },
      { first: 'ADMIN', second: 'ADMIN', broken: 'ADMIN', third: 'ADMIN' },
    );
    const result = remote([link('a', 9)]);
    await expect(
      addLinksOfOtherAdmins(deps, { ...input, remote: result }),
    ).resolves.toEqual({ answered: { id: 'third' }, reader: { id: 'third' } });
    expect(result.links.map(({ url }) => url)).toEqual(['a', 'b', 'c']);
    expect(result.links[0].requested).toBe(9);
    expect(result.scope).toBe('PARTIAL_ADMINS');
  });

  it('stops at an owner who sees everything', async () => {
    const { deps, getAllChannelInviteLinks } = setup(
      {
        owner: remote([link('a'), link('b')], {
          scope: 'ALL_ADMINS',
          expectedTotalLinks: 2,
        }),
        admin: remote([]),
      },
      { first: 'ADMIN', admin: 'ADMIN', owner: 'OWNER' },
    );
    const result = remote([]);
    await addLinksOfOtherAdmins(deps, { ...input, remote: result });
    expect(result).toMatchObject({ scope: 'ALL_ADMINS', expectedTotalLinks: 2 });
    expect(getAllChannelInviteLinks).toHaveBeenCalledTimes(1);
  });

  it('asks nobody else after a complete owner read', async () => {
    const { deps, getAllChannelInviteLinks } = setup({}, { second: 'ADMIN' });
    await addLinksOfOtherAdmins(deps, {
      ...input,
      remote: remote([link('a')], { scope: 'ALL_ADMINS' }),
    });
    expect(getAllChannelInviteLinks).not.toHaveBeenCalled();
  });
});

describe('two reads of one link', () => {
  it('keeps the counter read times when a second source fills missing data', () => {
    const started = new Date('2026-12-26T10:00:00Z');
    const finished = new Date('2026-12-26T10:00:01Z');
    const partial = link('a', 0, { requestedObserved: false });
    const complete = link('a', 7, { requestedReadStartedAt: started, requestedReadFinishedAt: finished });
    expect(mergeInviteObservation(partial, complete)).toMatchObject({ requested: 7, requestedReadStartedAt: started, requestedReadFinishedAt: finished });
  });
  it('does not turn a guessed revocation into a confirmed one when merging reads', () => {
    const confirmedActive = link('a', 7, { revoked: false, revokedObserved: true });
    const guess = link('a', 8, { revoked: true, revokedObserved: false });
    expect(mergeInviteObservation(confirmedActive, guess)).toMatchObject({ revoked: false, revokedObserved: true });
  });
  it('keeps a confirmed revocation and returns the same link when nothing is added', () => {
    const guess = link('a', 7, { revokedObserved: false });
    expect(
      mergeInviteObservation(guess, link('a', 7, { revoked: true })),
    ).toMatchObject({ revoked: true, revokedObserved: true, requested: 7 });
    const complete = link('b');
    expect(mergeInviteObservation(complete, link('b', 4))).toBe(complete);
  });
});

describe('tracked links after a limited list read', () => {
  async function refresh(
    detail: unknown,
    row: never,
    warnings: string[],
  ) {
    const getChannelInviteLink = jest.fn(async () => detail);
    const service = new TelegramInviteSyncService(
      {
        telegramUserAccountIntegration: { findMany: async () => [] },
      } as never,
      { getChannelInviteLink } as never,
      {} as never,
      { buildInviteAttributionMaps: async () => ({}) } as never,
      {} as never,
      { accountCredentials: () => ({}) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const persist = jest
      .spyOn(service, 'persistInviteLinkFromRemote')
      .mockResolvedValue({ upserted: { adCampaignId: null } } as never);
    jest.spyOn(service, 'recordSingleInviteObservation').mockResolvedValue();
    await (
      service as never as {
        refreshTrackedCampaignLinks(p: unknown): Promise<unknown>;
      }
    ).refreshTrackedCampaignLinks({
      workspaceId: 'w',
      channelId: 'c',
      account: { id: 'first' },
      channelReference: {},
      trackedLinks: [{ url: 'a', creatorTelegramUserId: null }],
      affectedCampaignIds: new Set(),
      progressStep: { current: 1, total: 1 },
      remote: remote([row], { warnings }),
    });
    return { getChannelInviteLink, saved: persist.mock.calls[0][0].link };
  }

  it('keeps the listed counters and sends nothing more from that account', async () => {
    const { getChannelInviteLink, saved } = await refresh(
      undefined,
      link('a', 7),
      ['FLOOD_WAIT_300'],
    );
    expect(getChannelInviteLink).not.toHaveBeenCalled();
    expect(saved).toMatchObject({ requested: 7 });
  });

  it('does not reopen a revoked link when only its counters were re-read', async () => {
    const { saved } = await refresh(
      link('a', 8, { revokedObserved: false }),
      link('a', 7, { revoked: true }),
      [],
    );
    expect(saved).toMatchObject({ revoked: true, requested: 8 });
  });

  it('does not retry a stalled account for later tracked links', async () => {
    const getChannelInviteLink = jest.fn().mockRejectedValue(new Error('invite read timed out'));
    const service = new TelegramInviteSyncService(
      { telegramUserAccountIntegration: { findMany: async () => [{ id: 'second' }] } } as never,
      { getChannelInviteLink } as never, {} as never,
      { buildInviteAttributionMaps: async () => ({}) } as never, {} as never,
      { accountCredentials: (account: unknown) => account } as never,
      {} as never, {} as never, {} as never, {} as never,
    );
    const persist = jest.spyOn(service, 'persistInviteLinkFromRemote')
      .mockResolvedValue({ upserted: { adCampaignId: null } } as never);
    jest.spyOn(service, 'recordSingleInviteObservation').mockResolvedValue();
    await (service as never as { refreshTrackedCampaignLinks(p: unknown): Promise<unknown> })
      .refreshTrackedCampaignLinks({
        workspaceId: 'w', channelId: 'c', account: { id: 'first' }, channelReference: {},
        trackedLinks: ['a', 'b'].map((url) => ({ url, creatorTelegramUserId: null })),
        affectedCampaignIds: new Set(), progressStep: { current: 1, total: 1 },
        remote: remote([link('a', 7), link('b', 8)]),
      });
    expect(getChannelInviteLink).toHaveBeenCalledTimes(2);
    expect(persist.mock.calls.map(([arg]) => arg.link.requested)).toEqual([7, 8]);
  });
});
