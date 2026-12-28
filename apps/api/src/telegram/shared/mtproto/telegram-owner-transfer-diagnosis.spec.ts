import { TelegramChannelAccessService } from '../../../domains/telegram/telegram-channels/telegram-channel-access.service';
import {
  TelegramChannelDataType,
  TelegramChannelSourceRole,
  TelegramSourceType,
} from '@prisma/client';
import { Api, type TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { ChatAdminRequiredError } from 'telegram/errors';
import { TelegramSourceAccessService } from '../imports/telegram-source-access.service';
import { ScheduledCancellationRejected } from './telegram-scheduled-cancellation-ack';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { countInviteLinkJoinsInPeriod } from './telegram-invite-period-count';

function inviteReader(creatorId: number) {
  const mtproto = new TelegramMtprotoClient();
  const actor = new Api.User({
    id: returnBigInt(creatorId),
    self: true,
    firstName: 'Fixture administrator',
  });
  const peer = new Api.Channel({
    id: returnBigInt(creatorId + 1),
    title: 'Fixture channel',
    date: 0,
    photo: new Api.ChatPhotoEmpty(),
    broadcast: true,
  });
  jest.spyOn(mtproto, 'getInviteAdminPhotoUrl').mockResolvedValue(null);
  return { mtproto, actor, peer };
}

describe('Owner transfer diagnosis — regression coverage', () => {
  it.each([
    'deleted',
    'published',
    'other channel',
    'incomplete',
    'updates too long',
    'empty updates',
    'unrelated updates',
    'permission rejected',
    'lost reply',
  ] as const)(
    'OT-05 requires an explicit cancellation ACK for the exact channel (%s)',
    async (outcome) => {
      const mtproto = new TelegramMtprotoClient();
      const channelId = returnBigInt(407);
      const peer = new Api.InputPeerChannel({
        channelId,
        accessHash: returnBigInt(1),
      });
      const update = new Api.UpdateDeleteScheduledMessages({
        peer: new Api.PeerChannel({
          channelId:
            outcome === 'other channel' ? returnBigInt(408) : channelId,
        }),
        messages: outcome === 'incomplete' ? [18] : [17],
        sentMessages: outcome === 'published' ? [99] : undefined,
      });
      const reply = outcome === 'updates too long'
        ? new Api.UpdatesTooLong()
        : outcome === 'empty updates' || outcome === 'unrelated updates'
          ? new Api.Updates({
              updates: outcome === 'empty updates' ? [] : [
                new Api.UpdateUserStatus({ userId: returnBigInt(1), status: new Api.UserStatusEmpty() }),
              ],
              users: [], chats: [], date: 1, seq: 1,
            })
          : new Api.UpdateShort({ update, date: 1 });
      const client = {
        getInputEntity: jest.fn().mockResolvedValue(peer),
        invoke: jest.fn(async (request: Api.messages.DeleteScheduledMessages) => {
          if (outcome === 'permission rejected') throw new ChatAdminRequiredError({ request });
          if (outcome === 'lost reply') throw new Error('Lost reply');
          return reply;
        }),
      } as unknown as TelegramClient;
      jest.spyOn(mtproto, 'createClient').mockResolvedValue(client);
      jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
      const deletion = mtproto.deleteScheduledPost({
        apiId: '1',
        apiHash: 'fixture',
        session: 'fixture',
        channelRef: '@fixture',
        messageIds: ['17'],
        beforeDelete: () => Promise.resolve(),
        scheduleAt: new Date(Date.now() + 300_000),
      });
      if (outcome === 'deleted')
        await expect(deletion).resolves.toBeUndefined();
      else if (outcome === 'permission rejected')
        await expect(deletion).rejects.toBeInstanceOf(
          ScheduledCancellationRejected,
        );
      else {
        await expect(deletion).rejects.not.toBeInstanceOf(
          ScheduledCancellationRejected,
        );
        await expect(deletion).rejects.toThrow(
          outcome === 'lost reply' ? 'Lost reply' : 'did not acknowledge',
        );
      }
    },
  );

  it.each([false, true])(
    'OT-01 skips an owner without the invite capability (alternative owner flag %p)',
    async (alternativeIsOwner) => {
      const service = new TelegramSourceAccessService({} as never);
      const source = (
        id: string,
        role: TelegramChannelSourceRole,
        canManageInviteLinks: boolean,
      ) => ({
        sourceId: id,
        sourceType: TelegramSourceType.MTPROTO,
        role,
        canBeUsedForAnalytics: true,
        permissions: { canManageInviteLinks },
      });
      const old = source(
        'previous-actor',
        TelegramChannelSourceRole.OWNER,
        false,
      );
      const fresh = source(
        'eligible-actor',
        alternativeIsOwner
          ? TelegramChannelSourceRole.OWNER
          : TelegramChannelSourceRole.ADMIN,
        true,
      );
      jest
        .spyOn(service, 'sourcesForChannel')
        .mockResolvedValue([old, fresh] as never);
      const selected = await service.bestMtprotoSource(
        'workspace',
        'channel',
        TelegramChannelDataType.INVITE_LINKS,
      );
      expect(selected?.sourceId).toBe(fresh.sourceId);
      expect(selected?.permissions.canManageInviteLinks).toBe(true);
    },
  );

  it('probes a new admin when the stored owner cannot resolve the channel', async () => {
    const catalog = new TelegramSourceAccessService({} as never);
    const oldRights = catalog.normalizeMtprotoPermissions({ isCreator: true });
    const newRights = catalog.normalizeMtprotoPermissions({ adminRights: { inviteUsers: true } });
    jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue([
      { sourceId: 'old', sourceType: 'MTPROTO', mtprotoPublishingEnabled: false, ...oldRights },
      { sourceId: 'new', sourceType: 'MTPROTO', mtprotoPublishingEnabled: false, ...newRights },
    ] as never);
    const upsert = jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
    const lookup = jest.fn().mockRejectedValueOnce(new Error('CHANNEL_PRIVATE')).mockResolvedValueOnce({
      kind: 'channel', telegramChatId: '423', isCreator: false, adminRights: { inviteUsers: true },
    });
    const access = new TelegramChannelAccessService(
      { telegramChannel: { findFirst: async () => ({ inviteOwnerProbeAfterId: null }) }, telegramUserAccountIntegration: { findMany: async () => [] } } as never,
      {} as never, { getPublicChannelInfo: lookup } as never,
      catalog, {} as never, {} as never, {} as never, { normalizeChatId: (id: string) => id } as never);
    jest.spyOn(access, 'connectedAccount').mockImplementation(async (_workspace, _channel, id) => ({ id, mtprotoPublishingEnabled: false }) as never);
    jest.spyOn(access, 'accountCredentials').mockReturnValue({ apiId: '1', apiHash: 'fixture', session: 'fixture' });
    const result = await access.verifiedSyncAccount('workspace', {
      id: 'channel', username: 'fixture_ch', telegramChatId: '423',
    }, TelegramChannelDataType.INVITE_LINKS);
    expect(result.id).toBe('new');
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('uses separate readers for history, invite links and stats without repeating the same access probe', async () => {
    const catalog = new TelegramSourceAccessService({} as never);
    const actors = [
      { sourceId: 'history', permissions: { adminRights: { postMessages: true, editMessages: true, deleteMessages: true }, canViewStats: false } },
      { sourceId: 'invites', permissions: { adminRights: { inviteUsers: true }, canViewStats: false } },
      { sourceId: 'stats', permissions: { canViewStats: true } },
    ];
    jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue(actors.map(({ sourceId, permissions }) => ({
      sourceId, sourceType: 'MTPROTO', mtprotoPublishingEnabled: false, ...catalog.normalizeMtprotoPermissions(permissions),
    })) as never);
    jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
    const lookup = jest.fn(async ({ session }: { session: string }) => ({
      kind: 'channel', telegramChatId: '423', ...actors.find((actor) => actor.sourceId === session)?.permissions,
    }));
    const access = new TelegramChannelAccessService(
      { telegramChannel: { findFirst: async () => ({ inviteOwnerProbeAfterId: null }) }, telegramUserAccountIntegration: { findMany: async () => [] } } as never,
      {} as never, { getPublicChannelInfo: lookup } as never,
      catalog, {} as never, {} as never, {} as never, { normalizeChatId: (id: string) => id } as never);
    jest.spyOn(access, 'connectedAccount').mockImplementation(async (_workspace, _channel, id) =>
      ({ id, mtprotoPublishingEnabled: false, sessionEncrypted: id }) as never);
    jest.spyOn(access, 'accountCredentials').mockImplementation((account) => ({
      apiId: '1', apiHash: 'fixture', session: account.sessionEncrypted ?? '',
    }));
    const channel = { id: 'channel', username: 'fixture_ch', telegramChatId: '423' };
    const reads = new Map();
    for (const [type, actor] of [
      [TelegramChannelDataType.POSTS, 'history'],
      [TelegramChannelDataType.INVITE_LINKS, 'invites'],
      [TelegramChannelDataType.STATS, 'stats'],
    ] as const) {
      await expect(access.verifiedSyncAccount('workspace', channel, type, undefined, reads)).resolves.toMatchObject({ id: actor });
    }
    await access.verifiedSyncAccount('workspace', channel, TelegramChannelDataType.INVITE_LINKS, undefined, reads);
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it.each([1, 2, 5, 8])(
    'OT-02 checks verified creator coverage with %d links advertised',
    async (expected) => {
      const { mtproto, actor, peer } = inviteReader(expected * 100);
      const invoke = jest.fn((request: unknown) => {
        if (request instanceof Api.users.GetFullUser) return { users: [actor] };
        if (request instanceof Api.channels.GetParticipants)
          return { users: [actor], participants: [] };
        if (request instanceof Api.messages.GetAdminsWithInvites) {
          return {
            admins: [{ adminId: actor.id, invitesCount: expected }],
            users: [actor],
          };
        }
        if (request instanceof Api.messages.GetExportedChatInvites) {
          if (expected === 8 && request.offsetLink && !request.revoked) throw new Error('network interrupted');
          return {
            count: request.revoked ? 0 : expected,
            invites: request.revoked
              ? []
              : [
                  {
                    link: `https://t.me/+fixture_${expected}`,
                    adminId: actor.id,
                    date: 50,
                  },
                ],
            users: [actor],
          };
        }
        if (request instanceof Api.messages.GetChatInviteImporters)
          return { count: 0 };
        throw new Error('Unexpected RPC in fixture');
      });
      const client = {
        invoke,
        getMe: jest.fn().mockResolvedValue(actor),
      } as unknown as TelegramClient;
      peer.adminRights = new Api.ChatAdminRights({ inviteUsers: true });
      const result = await mtproto['getAllChannelInviteLinksInternal'](
        client, peer, undefined, undefined, null, true,
      );
      expect(result.expectedTotalLinks).toBe(expected);
      expect(result.links).toHaveLength(1);
      expect(result.scope).toBe(expected === 1 ? 'ALL_ADMINS' : 'PARTIAL_ADMINS');
      if (expected === 8) expect(result.warnings).toContain('An invite-link page could not be read; earlier pages were preserved.');
    },
  );

  it.each([false, true])(
    'OT-03 preserves unknown for incomplete importers (requested=%p)',
    async (requested) => {
      const { mtproto } = inviteReader(900);
      const client = {
        invoke: jest
          .fn()
          .mockResolvedValue({ count: 4, importers: [], users: [] }),
      } as unknown as TelegramClient;
      const count = await countInviteLinkJoinsInPeriod(mtproto['inviteLinks']['context'], {
        client,
        peer: new Api.InputPeerSelf(),
        inviteLink: 'https://t.me/+fixture_importers',
        from: new Date('2026-11-01T00:00:00Z'),
        until: new Date('2026-11-20T00:00:00Z'),
        requested,
      });
      expect(count).toBeNull();
    },
  );

  it('OT-07 retains available post history when the invite directory denies access', async () => {
    const { mtproto, peer } = inviteReader(1200);
    const getMessages = jest
      .fn()
      .mockResolvedValue([{ date: '2026-11-14T12:00:00Z', views: 19 }]);
    const invoke = jest.fn(async (request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        throw Object.assign(new Error('CHAT_ADMIN_REQUIRED'), {
          errorMessage: 'CHAT_ADMIN_REQUIRED',
        });
      }
      throw new Error('Unexpected RPC in fixture');
    });
    const client = {
      getEntity: jest.fn().mockResolvedValue(peer),
      getMe: jest.fn().mockResolvedValue(null),
      getMessages,
      invoke,
    } as unknown as TelegramClient;
    jest.spyOn(mtproto, 'createClient').mockResolvedValue(client);
    jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
    await expect(
      mtproto.getChannelHistorical({
        apiId: '1',
        apiHash: 'synthetic',
        session: 'synthetic',
        channelRef: '@fixture',
        postLimit: 1,
      }),
    ).resolves.toMatchObject({
      dailyStats: [{ viewsCount: 19 }],
      inviteLinksUnavailable: true,
      inviteLinksDetailed: undefined,
    });
    await expect(mtproto.getChannelHistorical({
      apiId: '1', apiHash: 'synthetic', session: 'synthetic',
      channelRef: '@fixture', syncPosts: false, syncInviteLinks: true,
    })).rejects.toThrow('CHAT_ADMIN_REQUIRED');
    expect(getMessages).toHaveBeenCalledWith(peer, { limit: 1 });
    expect(
      invoke.mock.calls.some(
        ([request]) => request instanceof Api.messages.GetAdminsWithInvites,
      ),
    ).toBe(true);
  });

  it('keeps the sign of a stored Telegram channel access hash', async () => {
    const { mtproto, peer } = inviteReader(1600);
    const getEntity = jest.fn(async (input: Api.InputPeerChannel) => {
      if (input.accessHash.toString() !== '-7123456789012345678') {
        throw new Error('CHANNEL_INVALID');
      }
      return peer;
    });
    const client = { getEntity, getDialogs: jest.fn().mockResolvedValue([]) } as unknown as TelegramClient;

    const resolved = await mtproto.resolveStoredChannel(
      client,
      { telegramChatId: `-100${peer.id}`, telegramAccessHash: '-7123456789012345678' },
      true,
    );

    expect(resolved.channel.resolvedBy).toBe('stored-peer');
    expect(getEntity).toHaveBeenCalledTimes(1);
  });

  it('uses the connected account peer when the stored hash resolves the channel with a different hash', async () => {
    const { mtproto, peer } = inviteReader(1601);
    const accountPeer = new Api.InputPeerChannel({
      channelId: peer.id,
      accessHash: returnBigInt('19'),
    });
    const client = {
      getEntity: jest.fn().mockResolvedValue(peer),
      getInputEntity: jest.fn().mockResolvedValue(accountPeer),
    } as unknown as TelegramClient;

    await expect(
      mtproto.resolveStoredChannel(
        client,
        { telegramChatId: `-100${peer.id}`, telegramAccessHash: '17' },
        true,
      ),
    ).resolves.toMatchObject({ peer: accountPeer });
  });

  it('OT-17 rejects the peer for a recycled username when it disagrees with the stored channel ID', async () => {
    const { mtproto, peer } = inviteReader(1700);
    const inputPeer = new Api.InputPeerChannel({
      channelId: peer.id,
      accessHash: returnBigInt(17),
    });
    const getEntity = jest.fn().mockResolvedValue(peer);
    const client = {
      getDialogs: jest.fn().mockResolvedValue([]),
      getEntity,
      getInputEntity: jest.fn().mockResolvedValue(inputPeer),
      invoke: jest.fn((request: unknown) =>
        request instanceof Api.messages.GetChatInviteImporters
          ? { count: 0 }
          : { fullChat: { participantsCount: 2 } },
      ),
    } as unknown as TelegramClient;
    const storedId = String(peer.id.add(1));
    await expect(mtproto.resolveStoredChannel(client, {
      telegramChatId: storedId, username: 'reused_fixture',
    })).rejects.toThrow('Could not resolve the Telegram channel');
    expect(client.getInputEntity).not.toHaveBeenCalled();
  });
});

it('chooses a publishing owner over a non-publishing administrator for invite links', async () => {
  const prisma = { telegramChannel: { findFirst: async () => ({ inviteOwnerProbeAfterId: null }) },
    telegramUserAccountIntegration: { findMany: jest.fn().mockResolvedValue([]) } };
  const catalog = new TelegramSourceAccessService(prisma as never);
  jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue([
    { sourceId: 'admin', sourceType: 'MTPROTO', mtprotoPublishingEnabled: false,
      ...catalog.normalizeMtprotoPermissions({ adminRights: { inviteUsers: true } }) },
    { sourceId: 'owner', sourceType: 'MTPROTO', mtprotoPublishingEnabled: true,
      ...catalog.normalizeMtprotoPermissions({ isCreator: true }) },
  ] as never);
  const access = new TelegramChannelAccessService(prisma as never, {} as never, {
    getPublicChannelInfo: async ({ session }: { session: string }) => ({ kind: 'channel', telegramChatId: '423',
      isCreator: session === 'owner', adminRights: { inviteUsers: true } }),
  } as never, catalog, {} as never, {} as never, {} as never, { normalizeChatId: String } as never);
  jest.spyOn(access, 'connectedAccount').mockImplementation(async (_w, _c, id) =>
    ({ id, mtprotoPublishingEnabled: id === 'owner' }) as never);
  jest.spyOn(access, 'accountCredentials').mockImplementation((account) =>
    ({ apiId: '1', apiHash: 'fixture', session: (account as unknown as { id: string }).id }));
  await expect(access.verifiedSyncAccount('w', { id: 'c', username: null, telegramChatId: '423' },
    TelegramChannelDataType.INVITE_LINKS)).resolves.toMatchObject({ id: 'owner' });
});

it('prefers an unrecorded verified creator over a still eligible former owner unless pinned', async () => {
  const prisma = {
    telegramChannel: { findFirst: async () => ({ inviteOwnerProbeAfterId: null }) },
    telegramUserAccountIntegration: { findMany: jest.fn().mockResolvedValue([{ id: 'new' }]) },
  };
  const catalog = new TelegramSourceAccessService(prisma as never);
  jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue([{
    sourceId: 'old', sourceType: 'MTPROTO', mtprotoPublishingEnabled: false, ...catalog.normalizeMtprotoPermissions({ isCreator: true }),
  }] as never);
  const write = jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
  const lookup = jest.fn(async ({ session }) => ({
    kind: 'channel', telegramChatId: '423', isCreator: session === 'new',
    adminRights: { inviteUsers: true }, canViewStats: false,
  }));
  const access = new TelegramChannelAccessService(prisma as never, {} as never, { getPublicChannelInfo: lookup } as never,
    catalog, {} as never, {} as never, {} as never, { normalizeChatId: String } as never);
  jest.spyOn(access, 'connectedAccount').mockImplementation(async (_w, _c, id) => ({ id, mtprotoPublishingEnabled: false }) as never);
  jest.spyOn(access, 'accountCredentials').mockImplementation((account) => ({
    apiId: '1', apiHash: 'fixture', session: (account as unknown as { id: string }).id,
  }));
  const channel = { id: 'channel', username: 'fixture', telegramChatId: '423' };
  const sync = (id?: string) => access.verifiedSyncAccount('w', channel, TelegramChannelDataType.INVITE_LINKS, id);
  await expect(sync('old')).resolves.toMatchObject({ id: 'old' });
  expect(prisma.telegramUserAccountIntegration.findMany).not.toHaveBeenCalled();
  await expect(sync()).resolves.toMatchObject({ id: 'new' });
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'new', role: 'OWNER' }));
  expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(expect.objectContaining({
    take: 3, where: expect.objectContaining({ workspaceId: 'w' }),
  }));
  // A newly publishing owner remains usable with the shared-read protection.
  jest.mocked(access.connectedAccount).mockImplementation(async (_w, _c, id) =>
    ({ id, mtprotoPublishingEnabled: id === 'new' }) as never);
  lookup.mockClear();
  await expect(sync()).resolves.toMatchObject({ id: 'new' });
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('uses the matching full Telegram channel for a role probe, ignoring stale or unrelated entities', async () => {
  const { mtproto, peer } = inviteReader(500);
  const updated = new Api.Channel({
    id: peer.id, title: 'Updated', date: 0, photo: new Api.ChatPhotoEmpty(), creator: true,
  });
  const client = {
    getEntity: async () => peer,
    getInputEntity: async () => new Api.InputPeerChannel({ channelId: peer.id, accessHash: returnBigInt(1) }),
    invoke: async () => ({ chats: [inviteReader(600).peer, updated] }),
  };
  jest.spyOn(mtproto, 'createClient').mockResolvedValue(client as never);
  jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
  await expect(mtproto.getPublicChannelInfo({
    apiId: '1', apiHash: 'fixture', session: 'fixture', accessOnly: true,
    channel: { telegramChatId: '501', username: 'fixture_channel' },
  })).resolves.toMatchObject({ isCreator: true, telegramChatId: '501' });
});

it('does not certify admin absence or grant rights from a minimal dialog', async () => {
  const { mtproto, peer } = inviteReader(500);
  peer.min = true;
  peer.creator = true;
  const client = { getDialogs: async () => [{ isChannel: true, entity: peer, id: peer.id }] };
  jest.spyOn(mtproto, 'createClient').mockResolvedValue(client as never);
  jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
  await expect(mtproto.getAdminChannelsWithProfile(
    { apiId: '1', apiHash: 'fixture', session: 'fixture' },
    { includeProfile: false, includeChannelPhotos: false },
  )).resolves.toMatchObject({ complete: false, channels: [] });
});

it('reaches an older unrecorded owner behind two admins and two unrelated recent accounts', async () => {
  let after: string | null = null;
  const rows = ['publisher', 'recent1', 'recent2', 'owner', 'admin1', 'admin2'];
  const prisma = {
    telegramChannel: {
      findFirst: async () => ({ inviteOwnerProbeAfterId: after }),
      updateMany: jest.fn(async ({ where, data }) => {
        expect(where).toMatchObject({ workspaceId: 'w', id: 'c', inviteOwnerProbeAfterId: after });
        after = data.inviteOwnerProbeAfterId;
        return { count: 1 };
      }),
    },
    telegramUserAccountIntegration: {
      findMany: jest.fn(async ({ where, take, cursor, skip = 0 }) => {
        const start = cursor ? rows.indexOf(cursor.id) + skip : 0;
        return rows.slice(start)
          .filter((id) => !where.id.notIn.includes(id) && (where.mtprotoPublishingEnabled !== false || id !== 'publisher'))
          .slice(0, take).map((id) => ({ id }));
      }),
    },
  };
  const catalog = new TelegramSourceAccessService(prisma as never);
  jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue(['admin1', 'admin2'].map((sourceId) => ({
    sourceId, sourceType: 'MTPROTO', mtprotoPublishingEnabled: false,
    ...catalog.normalizeMtprotoPermissions({ adminRights: { inviteUsers: true } }),
  })) as never);
  const write = jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
  const probe = jest.fn(async ({ session }) => {
    if (session.startsWith('recent') || session === 'publisher') throw new Error('CHANNEL_PRIVATE');
    return { kind: 'channel', telegramChatId: '423', isCreator: session === 'owner', adminRights: { inviteUsers: true } };
  });
  const pass = async () => {
    probe.mockClear();
    const access = new TelegramChannelAccessService(prisma as never, {} as never, { getPublicChannelInfo: probe } as never,
      catalog, {} as never, {} as never, {} as never, { normalizeChatId: String } as never);
    jest.spyOn(access, 'connectedAccount').mockImplementation(async (_w, _c, id) =>
      ({ id, sessionEncrypted: id, mtprotoPublishingEnabled: false }) as never);
    jest.spyOn(access, 'accountCredentials').mockImplementation(({ sessionEncrypted }) =>
      ({ apiId: '1', apiHash: 'fixture', session: sessionEncrypted! }));
    const result = await access.verifiedSyncAccount('w', {
      id: 'c', username: null, telegramChatId: '423',
    }, TelegramChannelDataType.INVITE_LINKS);
    return { selected: result.id, probes: probe.mock.calls.map(([input]) => input.session) };
  };
  await expect(pass()).resolves.toEqual({ selected: 'admin1', probes: ['admin1', 'admin2', 'publisher', 'recent1'] });
  await expect(pass()).resolves.toEqual({ selected: 'owner', probes: ['admin1', 'admin2', 'recent2', 'owner'] });
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'owner', role: 'OWNER' }));
  expect(after).toBe('owner');
});
