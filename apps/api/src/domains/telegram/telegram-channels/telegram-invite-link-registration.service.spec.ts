import { maxLength } from 'class-validator';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InviteCreationAccessLost } from '@api/telegram/shared/invites/telegram-invite-link-creator.service';
import { TelegramInviteLinkRegistrationService } from './telegram-invite-link-registration.service';

describe('TelegramInviteLinkRegistrationService', () => {
  const channel = {
    id: 'channel-1',
    username: 'channel',
    telegramChatId: '1001',
    inviteLink: null,
    telegramAccessHash: '55',
  };
  const remote = {
    url: 'https://t.me/+valid',
    title: 'Legacy link',
    telegramCreatorUserId: '42',
    creatorUsername: 'owner',
    creatorFirstName: 'Owner',
    creatorLastName: null,
    creatorPhotoUrl: 'data:image/jpeg;base64,avatar',
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    startDate: null,
    expireDate: null,
    usageLimit: null,
    usage: 3,
    requested: 0,
    requestNeeded: false,
    permanent: true,
    revoked: false,
  };

  function createService(overrides?: {
    foundChannel?: typeof channel | null;
    remote?: typeof remote;
  }) {
    const foundChannel =
      overrides &&
      Object.prototype.hasOwnProperty.call(overrides, 'foundChannel')
        ? overrides.foundChannel
        : channel;
    const prisma = {
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      telegramUserAccountIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue(foundChannel),
      },
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const access = {
      sourceDisplayName: jest.fn((account) => account.label),
      bestMtprotoAccountId: jest.fn().mockResolvedValue('account-1'),
      connectedAccount: jest.fn().mockResolvedValue({ id: 'account-1' }),
      accountCredentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const mtproto = {
      getPublicChannelInfo: jest.fn(),
      getChannelInviteLink: jest
        .fn()
        .mockResolvedValue(overrides?.remote ?? remote),
      createChannelInviteLink: jest
        .fn()
        .mockResolvedValue(overrides?.remote ?? remote),
    };
    const attribution = {
      buildInviteAttributionMaps: jest.fn().mockResolvedValue({ members: [] }),
    };
    const inviteSync = {
      recordSingleInviteObservation: jest.fn(),
      persistInviteLinkFromRemote: jest
        .fn()
        .mockResolvedValue({ upserted: { id: 'stored-link', joinedCount: remote.usage, requestedCount: remote.requested } }),
    };
    const inviteCreator = {
      create: jest.fn().mockResolvedValue(overrides?.remote ?? remote),
    };
    const botInviteCreator = {
      create: jest.fn().mockResolvedValue({ ...remote, creatorFirstName: 'Nexeloq' }),
      account: jest.fn().mockResolvedValue(null),
    };
    const sourceAccess = {
      scoreSource: jest.fn().mockReturnValue(0),
      sourcesForChannel: jest.fn().mockResolvedValue([
        {
          sourceId: 'account-1',
          sourceType: 'MTPROTO',
          permissions: { canManageInviteLinks: true },
        },
      ]),
    };
    return {
      service: new TelegramInviteLinkRegistrationService(
        prisma as never,
        workspaceService as never,
        access as never,
        mtproto as never,
        inviteCreator as never,
        attribution as never,
        inviteSync as never,
        sourceAccess as never,
        botInviteCreator as never,
      ),
      prisma,
      access,
      mtproto,
      inviteCreator,
      inviteSync,
      sourceAccess,
      botInviteCreator,
    };
  }

  it('creates and persists the link with Nexeloq when the system bot is selected', async () => {
    const { service, botInviteCreator, inviteCreator, inviteSync } = createService();
    const result = await service.create('user-1', 'channel-1', {
      title: 'Bot invite', mtprotoAccountId: 'system-bot-production', requestNeeded: true,
    });
    expect(botInviteCreator.create).toHaveBeenCalledWith('workspace-1', channel, expect.objectContaining({ title: 'Bot invite' }));
    expect(inviteCreator.create).not.toHaveBeenCalled();
    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'workspace-1', channelId: 'channel-1', link: expect.objectContaining({ creatorFirstName: 'Nexeloq' }),
    }));
    expect(result.creatorFirstName).toBe('Nexeloq');
  });

  it('includes Nexeloq and its permission state in available creators', async () => {
    const { service, botInviteCreator } = createService();
    botInviteCreator.account.mockResolvedValue({ sourceId: 'system-bot-production', displayName: 'Nexeloq', avatarUrl: null, role: 'ADMIN', canCreate: false, unavailableReason: 'Grant permission' });
    await expect(service.accounts('user-1', 'channel-1', true)).resolves.toEqual([
      expect.objectContaining({ sourceId: 'system-bot-production', canCreate: false }),
    ]);
    await expect(service.accounts('user-1', 'channel-1')).resolves.toEqual([]);
  });

  it('does not use the system bot as an MTProto reader when registering an existing link', async () => {
    const { service, sourceAccess, botInviteCreator, access, mtproto } = createService();
    sourceAccess.sourcesForChannel.mockResolvedValue([]);
    botInviteCreator.account.mockResolvedValue({ sourceId: 'system-bot-production', displayName: 'Nexeloq', avatarUrl: null, role: 'ADMIN', canCreate: true });
    await expect(service.register('user-1', 'channel-1', 'https://t.me/+valid')).rejects.toThrow(/Connect the channel owner/);
    expect(access.connectedAccount).not.toHaveBeenCalled();
    expect(mtproto.getChannelInviteLink).not.toHaveBeenCalled();
  });

  it('keeps a partial MTProto reading without attempting the bot as a reader', async () => {
    const { service, prisma, botInviteCreator, access, mtproto } = createService();
    prisma.telegramInviteLink.findMany.mockResolvedValue([{ url: remote.url, name: remote.title, creatorTelegramUserId: '42' }]);
    botInviteCreator.account.mockResolvedValue({ sourceId: 'system-bot-production', displayName: 'Nexeloq', avatarUrl: null, role: 'ADMIN', canCreate: true });
    mtproto.getChannelInviteLink.mockResolvedValue({ ...remote, usageObserved: false });
    await expect(service.register('user-1', 'channel-1', remote.url)).resolves.toMatchObject({ currentJoinedCount: null });
    expect(access.connectedAccount).toHaveBeenCalledTimes(1);
    expect(access.connectedAccount).not.toHaveBeenCalledWith('workspace-1', 'channel-1', 'system-bot-production');
  });

  it('offers the verified new owner and excludes old and mismatched accounts', async () => {
    const { service, prisma, access, mtproto } = createService();
    prisma.telegramUserAccountIntegration.findMany.mockResolvedValue([
      { id: 'old', label: 'Old', isPreferredInviteLinkAccount: true },
      { id: 'new', label: 'New', photoUrl: null, isPreferredInviteLinkAccount: false },
      { id: 'wrong', label: 'Different channel' },
    ]);
    access.accountCredentials.mockImplementation((account) => ({ apiId: '1', apiHash: 'hash', session: account.id }));
    mtproto.getPublicChannelInfo
      .mockResolvedValueOnce({ kind: 'channel', telegramChatId: channel.telegramChatId, adminRights: { inviteUsers: false } })
      .mockResolvedValueOnce({ kind: 'channel', telegramChatId: channel.telegramChatId, isCreator: true })
      .mockResolvedValueOnce({ kind: 'channel', telegramChatId: '98765', isCreator: true });
    await expect(service.accounts('user-1', 'channel-1')).resolves.toEqual([
      { sourceId: 'new', displayName: 'New', role: 'OWNER', avatarUrl: null, isPreferredInviteLinkAccount: false },
    ]);
    expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace-1', isActive: true }),
    }));
  });

  it('verifies and persists a legacy link for the workspace channel', async () => {
    const { service, prisma, mtproto, inviteSync } = createService();

    await expect(
      service.register('user-1', 'channel-1', 'https://t.me/+valid'),
    ).resolves.toEqual({
      id: 'stored-link',
      name: 'Legacy link',
      url: 'https://t.me/+valid',
      workspaceId: 'workspace-1',
      currentJoinedCount: 3,
      currentRequestedCount: 0,
      joinedWithinPeriod: null,
    });

    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'channel-1', workspaceId: 'workspace-1', isActive: true },
      }),
    );
    expect(mtproto.getChannelInviteLink).toHaveBeenCalledWith(
      expect.objectContaining({ channel, inviteLink: 'https://t.me/+valid' }),
    );
    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        channelId: 'channel-1',
        link: remote,
      }),
    );
  });

  it('normalizes a pasted link before lookup and Telegram verification', async () => {
    const { service, prisma, mtproto } = createService();

    await service.register('user-1', 'channel-1', '  t.me/+valid?utm=1  ');

    expect(prisma.telegramInviteLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
          url: { in: ['t.me/+valid?utm=1', 'https://t.me/+valid', 'https://t.me/joinchat/valid'] },
        },
      }),
    );
    expect(mtproto.getChannelInviteLink).toHaveBeenCalledWith(
      expect.objectContaining({ inviteLink: 'https://t.me/+valid' }),
    );
  });

  it('rejects text that is not a Telegram invite link with a clear message', async () => {
    const { service, mtproto } = createService();

    await expect(
      service.register('user-1', 'channel-1', 'https://example.com/+valid'),
    ).rejects.toThrow(/Telegram invite link/);
    expect(mtproto.getChannelInviteLink).not.toHaveBeenCalled();
  });

  it('returns the stored link when the same link is added concurrently', async () => {
    const { service, prisma, inviteSync } = createService();
    inviteSync.persistInviteLinkFromRemote.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    prisma.telegramInviteLink.findUnique.mockResolvedValueOnce({
      id: 'stored-link',
      name: 'Legacy link',
      url: 'https://t.me/+valid',
      joinedCount: 3,
      requestedCount: 0,
      joinedObserved: true,
      requestedObserved: true,
    });

    await expect(
      service.register('user-1', 'channel-1', 'https://t.me/+valid'),
    ).resolves.toMatchObject({ id: 'stored-link', url: 'https://t.me/+valid' });
  });

  it.each([
    ['https://t.me/joinchat/AbC_d-E', 'https://t.me/+AbC_d-E'],
    ['https://www.t.me/+AbC_d-E', 'https://t.me/+AbC_d-E'],
    ['tg://join?invite=AbC_d-E', 'https://t.me/+AbC_d-E'],
    ['+AbC_d-E', 'https://t.me/+AbC_d-E'],
  ])('canonicalizes %s keeping hash case', async (input, expected) => {
    const { service, mtproto } = createService();
    await service.register('user-1', 'channel-1', input);
    expect(mtproto.getChannelInviteLink).toHaveBeenCalledWith(
      expect.objectContaining({ inviteLink: expected }),
    );
  });

  it('keeps refreshing a stored joinchat link of a previous owner', async () => {
    const { service, prisma, mtproto } = createService();
    prisma.telegramInviteLink.findMany.mockResolvedValueOnce([{
      url: 'https://t.me/joinchat/valid', name: 'Old', creatorTelegramUserId: '7',
      creatorFirstName: 'Old', creatorLastName: null, creatorPhotoUrl: null,
      creatorUsername: 'old', telegramCreatedAt: null, expireDate: null,
      memberLimit: null, createsJoinRequest: true, isRevoked: false,
    }]);

    await service.register('user-1', 'channel-1', 'https://t.me/+valid');

    expect(mtproto.getChannelInviteLink).toHaveBeenCalledWith(
      expect.objectContaining({
        inviteLink: 'https://t.me/joinchat/valid',
        knownInvite: expect.objectContaining({
          url: 'https://t.me/joinchat/valid',
          telegramCreatorUserId: '7',
        }),
      }),
    );
  });

  it('refreshes the exact pasted row when both URL forms are stored', async () => {
    const { service, prisma, inviteSync } = createService();
    const row = (url: string) => ({
      url, name: 'x', creatorTelegramUserId: null, creatorFirstName: null,
      creatorLastName: null, creatorPhotoUrl: null, creatorUsername: null,
      telegramCreatedAt: null, expireDate: null, memberLimit: null,
      createsJoinRequest: true, isRevoked: false,
    });
    prisma.telegramInviteLink.findMany.mockResolvedValueOnce([
      row('https://t.me/+valid'), row('https://t.me/joinchat/valid'),
    ]);

    await service.register('user-1', 'channel-1', 'https://t.me/joinchat/valid');

    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledWith(
      expect.objectContaining({
        link: expect.objectContaining({ url: 'https://t.me/joinchat/valid' }),
      }),
    );
  });

  it.each([true, null])(
    'reports counters unknown after a duplicate when Telegram did not confirm them (stored flag %s)',
    async (flag) => {
      const { service, prisma, inviteSync, mtproto } = createService();
      mtproto.getChannelInviteLink.mockResolvedValue({
        ...remote, requestedObserved: false, requested: 0,
      });
      inviteSync.persistInviteLinkFromRemote.mockRejectedValueOnce(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );
      prisma.telegramInviteLink.findUnique.mockResolvedValueOnce({
        id: 'stored-link', name: 'Legacy link', url: 'https://t.me/+valid',
        joinedCount: 3, requestedCount: 9, joinedObserved: true, requestedObserved: flag,
      });

      await expect(
        service.register('user-1', 'channel-1', 'https://t.me/+valid'),
      ).resolves.toMatchObject({ currentJoinedCount: 3, currentRequestedCount: null });
    },
  );

  it('resets observation flags only on the refreshed row when Telegram cannot be read', async () => {
    const { service, prisma, mtproto } = createService();
    const row = (url: string) => ({
      url, name: 'x', creatorTelegramUserId: null, creatorFirstName: null,
      creatorLastName: null, creatorPhotoUrl: null, creatorUsername: null,
      telegramCreatedAt: null, expireDate: null, memberLimit: null,
      createsJoinRequest: true, isRevoked: false,
    });
    prisma.telegramInviteLink.findMany.mockResolvedValueOnce([
      row('https://t.me/+valid'), row('https://t.me/joinchat/valid'),
    ]);
    mtproto.getChannelInviteLink.mockRejectedValue(new Error('read failed'));

    await expect(
      service.register('user-1', 'channel-1', 'https://t.me/joinchat/valid'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.telegramInviteLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ url: 'https://t.me/joinchat/valid' }),
      }),
    );
  });

  it.each(['я', '😀'])('measures link length like the DTO (code points, %s)', async (char) => {
    const base = 'https://t.me/+valid?utm_content=';
    const at = (count: number) => base + char.repeat(count - [...base].length);
    const { service } = createService();
    for (const [count, accepted] of [[512, true], [513, false]] as const) {
      const url = at(count);
      expect(maxLength(url, 512)).toBe(accepted);
      const call = service.register('user-1', 'channel-1', url);
      if (accepted) await expect(call).resolves.toMatchObject({ url: 'https://t.me/+valid' });
      else await expect(call).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rethrows persistence errors that are not a duplicate', async () => {
    const { service, inviteSync } = createService();
    inviteSync.persistInviteLinkFromRemote.mockRejectedValueOnce(new Error('db down'));
    await expect(
      service.register('user-1', 'channel-1', 'https://t.me/+valid'),
    ).rejects.toThrow('db down');
  });

  it('does not expose channels from another workspace', async () => {
    const { service, mtproto } = createService({ foundChannel: null });

    await expect(
      service.register('user-1', 'other-channel', 'https://t.me/+valid'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mtproto.getChannelInviteLink).not.toHaveBeenCalled();
  });

  it('rejects a revoked link without persisting it', async () => {
    const { service, inviteSync } = createService({
      remote: { ...remote, revoked: true },
    });

    await expect(
      service.register('user-1', 'channel-1', 'https://t.me/+revoked'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(inviteSync.persistInviteLinkFromRemote).not.toHaveBeenCalled();
  });

  it('creates and persists a named Telegram invite link with an authorized MTProto account', async () => {
    const { service, inviteCreator, inviteSync, sourceAccess } =
      createService();
    await expect(
      service.create('user-1', 'channel-1', {
        title: 'Mutual promotion',
        mtprotoAccountId: 'account-1',
      }),
    ).resolves.toEqual({
      id: 'stored-link',
      joinedCount: 3,
      requestedCount: 0,
      name: 'Legacy link',
      url: 'https://t.me/+valid',
      creatorTelegramUserId: '42',
      creatorIsSystemBot: false,
      creatorUsername: 'owner',
      creatorFirstName: 'Owner',
      creatorLastName: null,
      creatorPhotoUrl: 'data:image/jpeg;base64,avatar',
    });

    expect(sourceAccess.sourcesForChannel).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
    );
    expect(inviteCreator.create).toHaveBeenCalledWith(
      expect.objectContaining({ channel, title: 'Mutual promotion' }),
    );
    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledWith(
      expect.objectContaining({ link: remote }),
    );
  });

  it('passes the requested Telegram-only link settings to the MTProto creator', async () => {
    const { service, inviteCreator } = createService();
    // The service refuses a past date, so the date must stay ahead of the clock.
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();

    await service.create('user-1', 'channel-1', {
      title: 'Paid VP',
      requestNeeded: false,
      expiresAt,
      usageLimit: 50,
      monthlyFeeStars: 100,
    });

    expect(inviteCreator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestNeeded: false,
        expiresAt: new Date(expiresAt),
        usageLimit: 50,
        monthlyFeeStars: 100,
      }),
    );
  });
  it('tries the other connected invite reader after the first loses access', async () => {
    const { service, mtproto, sourceAccess, inviteSync } = createService();
    sourceAccess.sourcesForChannel.mockResolvedValue(['former-owner', 'current-owner'].map((sourceId) => ({
      sourceId, sourceType: 'MTPROTO', permissions: { canManageInviteLinks: true },
    })));
    mtproto.getChannelInviteLink.mockRejectedValueOnce(new Error('CHAT_ADMIN_REQUIRED'));
    await expect(service.register('user-1', channel.id, remote.url)).resolves.toMatchObject({ id: 'stored-link' });
    expect(mtproto.getChannelInviteLink).toHaveBeenCalledTimes(2);
    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledTimes(1);
  });

  describe('a link made in Telegram that the workspace has not stored yet', () => {
    const fresh = 'https://t.me/+campaign';
    const link = { ...remote, url: fresh, title: 'Campaign', usage: 0 };
    type Reader = { session: string };
    const rpc = (errorMessage: string) =>
      Object.assign(new Error(errorMessage), { errorMessage });
    const readers = (lookup: jest.Mock) =>
      lookup.mock.calls.map((call: [Reader]) => call[0].session);
    // The stored access rows know only an administrator; the owner is connected
    // but appears only in the live account check.
    function withOwnerOutsideStoredAccess() {
      const context = createService({ remote: link });
      const { prisma, access, mtproto, sourceAccess } = context;
      sourceAccess.sourcesForChannel.mockResolvedValue([
        {
          sourceId: 'admin',
          sourceType: 'MTPROTO',
          permissions: { canManageInviteLinks: true },
        },
      ]);
      prisma.telegramUserAccountIntegration.findMany.mockResolvedValue([
        {
          id: 'admin',
          label: 'Admin',
          photoUrl: null,
          isPreferredInviteLinkAccount: false,
        },
        {
          id: 'owner',
          label: 'Owner',
          photoUrl: null,
          isPreferredInviteLinkAccount: false,
        },
      ]);
      access.connectedAccount.mockImplementation(
        (_workspace: string, _channel: string, id: string) =>
          Promise.resolve({ id }),
      );
      access.accountCredentials.mockImplementation(
        (account: { id: string }) => ({
          apiId: '1',
          apiHash: 'hash',
          session: account.id,
        }),
      );
      mtproto.getPublicChannelInfo.mockImplementation(({ session }: Reader) =>
        Promise.resolve({
          kind: 'channel',
          telegramChatId: channel.telegramChatId,
          ...(session === 'owner'
            ? { isCreator: true }
            : { adminRights: { inviteUsers: true } }),
        }),
      );
      return context;
    }

    it('reads it through the connected owner when the stored administrator cannot (reported 400)', async () => {
      const { service, mtproto, inviteSync } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockImplementation(({ session }: Reader) =>
        session === 'owner'
          ? Promise.resolve(link)
          : Promise.reject(rpc('INVITE_HASH_EXPIRED')),
      );

      await expect(
        service.register('user-1', channel.id, fresh),
      ).resolves.toMatchObject({
        id: 'stored-link',
        name: 'Campaign',
        url: fresh,
      });
      expect(readers(mtproto.getChannelInviteLink)).toEqual(['admin', 'owner']);
      expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledTimes(1);
    });

    it('does not ask other accounts when a stored source already read the link', async () => {
      const { service, mtproto } = withOwnerOutsideStoredAccess();

      await expect(
        service.register('user-1', channel.id, fresh),
      ).resolves.toMatchObject({ url: fresh });
      expect(mtproto.getChannelInviteLink).toHaveBeenCalledTimes(1);
      expect(mtproto.getPublicChannelInfo).not.toHaveBeenCalled();
    });

    it('rejects a link of another channel with a clear message and stores nothing', async () => {
      const { service, mtproto, inviteSync } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockImplementation(({ session }: Reader) =>
        Promise.reject(
          session === 'owner'
            ? new BadRequestException('Telegram invite link has expired.')
            : rpc('CHAT_ADMIN_REQUIRED'),
        ),
      );

      const call = service.register(
        'user-1',
        channel.id,
        'https://t.me/+foreign',
      );
      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toThrow(
        /does not list this invite link for this channel/,
      );
      expect(inviteSync.persistInviteLinkFromRemote).not.toHaveBeenCalled();
    });

    it('says the owner is needed when only administrators could be asked', async () => {
      const { service, prisma, mtproto } = withOwnerOutsideStoredAccess();
      prisma.telegramUserAccountIntegration.findMany.mockResolvedValue([
        {
          id: 'admin',
          label: 'Admin',
          photoUrl: null,
          isPreferredInviteLinkAccount: false,
        },
      ]);
      mtproto.getChannelInviteLink.mockRejectedValue(
        rpc('INVITE_HASH_EXPIRED'),
      );

      await expect(
        service.register('user-1', channel.id, fresh),
      ).rejects.toThrow(/channel owner/);
    });

    it('names the missing connection when no account manages the channel', async () => {
      const { service, mtproto, sourceAccess } = createService();
      sourceAccess.sourcesForChannel.mockResolvedValue([]);

      await expect(
        service.register('user-1', channel.id, fresh),
      ).rejects.toThrow(/No connected Telegram account/);
      expect(mtproto.getChannelInviteLink).not.toHaveBeenCalled();
    });

    it('asks to retry without asking other accounts when Telegram did not answer', async () => {
      const { service, mtproto } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockRejectedValue(
        new Error('Telegram invite-link lookup timed out'),
      );

      await expect(
        service.register('user-1', channel.id, fresh),
      ).rejects.toThrow(/Try again/);
      expect(mtproto.getPublicChannelInfo).not.toHaveBeenCalled();
    });

    it('asks to retry when the owner hit a flood wait, whatever administrators were told', async () => {
      const { service, mtproto } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockImplementation(({ session }: Reader) =>
        Promise.reject(
          rpc(session === 'owner' ? 'FLOOD_WAIT_30' : 'INVITE_HASH_EXPIRED'),
        ),
      );

      await expect(
        service.register('user-1', channel.id, fresh),
      ).rejects.toThrow(/Try again/);
    });

    it('points at channel access when the stored owner is refused and the live check misses it', async () => {
      const { service, mtproto, sourceAccess } = withOwnerOutsideStoredAccess();
      sourceAccess.sourcesForChannel.mockResolvedValue([
        { sourceId: 'owner', sourceType: 'MTPROTO', role: 'OWNER' },
      ]);
      mtproto.getPublicChannelInfo.mockRejectedValue(new Error('timed out'));
      mtproto.getChannelInviteLink.mockRejectedValue(
        rpc('CHAT_ADMIN_REQUIRED'),
      );

      await expect(
        service.register('user-1', channel.id, fresh),
      ).rejects.toThrow(/Refresh channel access/);
    });

    it('keeps a partial reading of a new link without asking other accounts', async () => {
      const { service, mtproto, inviteSync } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockResolvedValue({
        ...link,
        usageObserved: false,
      });

      await expect(
        service.register('user-1', channel.id, fresh),
      ).resolves.toMatchObject({ url: fresh, currentJoinedCount: null });
      expect(mtproto.getPublicChannelInfo).not.toHaveBeenCalled();
      expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledTimes(1);
    });

    it('counts the campaign period of a new link through the owner', async () => {
      const { service, mtproto } = withOwnerOutsideStoredAccess();
      mtproto.getChannelInviteLink.mockImplementation(({ session }: Reader) =>
        session === 'owner'
          ? Promise.resolve({ ...link, joinedWithinPeriod: 4 })
          : Promise.reject(rpc('INVITE_HASH_EXPIRED')),
      );
      const period = { from: new Date('2026-12-01'), until: new Date() };

      await expect(
        service.register('user-1', channel.id, fresh, period),
      ).resolves.toMatchObject({ url: fresh, joinedWithinPeriod: 4 });
      expect(mtproto.getChannelInviteLink).toHaveBeenLastCalledWith(
        expect.objectContaining({ session: 'owner', joinedFrom: period.from }),
      );
    });

    it('refreshes the stored row instead of adding a second one when the link is added again', async () => {
      const { service, prisma, mtproto, inviteSync } =
        withOwnerOutsideStoredAccess();
      await service.register('user-1', channel.id, fresh);
      prisma.telegramInviteLink.findMany.mockResolvedValueOnce([
        {
          url: fresh,
          name: 'Campaign',
          creatorTelegramUserId: '42',
          creatorFirstName: 'Owner',
          creatorLastName: null,
          creatorPhotoUrl: null,
          creatorUsername: 'owner',
          telegramCreatedAt: null,
          expireDate: null,
          memberLimit: null,
          createsJoinRequest: false,
          isRevoked: false,
        },
      ]);

      await expect(
        service.register('user-1', channel.id, `  ${fresh}?utm=1 `),
      ).resolves.toMatchObject({ url: fresh });
      expect(mtproto.getChannelInviteLink.mock.lastCall).toMatchObject([
        { inviteLink: fresh, knownInvite: { url: fresh } },
      ]);
      expect(
        inviteSync.persistInviteLinkFromRemote.mock.lastCall,
      ).toMatchObject([{ link: { url: fresh } }]);
    });
  });

  it.each([true, false])('fails over creation only on definite preflight denial (%p)', async (preflight) => {
    const { service, inviteCreator, sourceAccess } = createService();
    sourceAccess.sourcesForChannel.mockResolvedValue(['former-owner', 'new-owner'].map((sourceId) => ({
      sourceId, sourceType: 'MTPROTO', permissions: { canManageInviteLinks: true },
    })));
    inviteCreator.create.mockRejectedValueOnce(preflight
      ? new InviteCreationAccessLost() : new Error('Export result unknown'));
    const result = service.create('user-1', channel.id, { title: 'Fixture' });
    if (preflight) await expect(result).resolves.toMatchObject({ id: 'stored-link' });
    else await expect(result).rejects.toThrow('Export result unknown');
    expect(inviteCreator.create).toHaveBeenCalledTimes(preflight ? 2 : 1);
  });

});
