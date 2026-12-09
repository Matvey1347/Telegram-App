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
      ),
      prisma,
      access,
      mtproto,
      inviteCreator,
      inviteSync,
      sourceAccess,
    };
  }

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
    const expiresAt = '2027-01-01T12:00:00.000Z';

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
