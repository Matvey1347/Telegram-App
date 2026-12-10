import { TelegramChannelDataType } from '@prisma/client';
import {
  inviteLinkAutoSyncChannelWhere,
  TelegramInviteLinksAutoSyncService,
} from './telegram-invite-links-auto-sync.service';

describe('TelegramInviteLinksAutoSyncService', () => {
  const cutoff = new Date('2026-11-01T00:00:00.000Z');
  const channel = (id: string, inviteLinksSyncFrom: Date | null = null) => ({
    id,
    username: null,
    telegramChatId: `-100${id.length}`,
    inviteLink: null,
    telegramAccessHash: 'hash',
    inviteLinksSyncFrom,
  });
  const remoteLink = (code: string, requestNeeded = false) => ({
    url: `https://t.me/+${code}`,
    title: `External ${code}`,
    requestNeeded,
    usage: 3,
    requested: requestNeeded ? 2 : 0,
  });

  function setup(
    channels: ReturnType<typeof channel>[],
    catalogUrls: string[] = [],
  ) {
    const prisma = {
      telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      telegramInviteLink: {
        findMany: jest
          .fn()
          .mockResolvedValue(catalogUrls.map((url) => ({ url }))),
      },
    };
    const access = {
      bestMtprotoAccountId: jest.fn().mockResolvedValue('account-1'),
      connectedAccount: jest.fn().mockResolvedValue({ id: 'account-1' }),
      accountCredentials: jest.fn().mockReturnValue({ session: 's' }),
      mtprotoChannelReference: jest.fn((value: { telegramChatId: string }) => ({
        telegramChatId: value.telegramChatId,
      })),
      verifiedSyncAccount: jest.fn(),
    };
    const mtproto = {
      getAllChannelInviteLinks: jest.fn().mockResolvedValue({
        scope: 'ALL_ADMINS',
        links: [
          remoteLink('known'),
          remoteLink('legacy'),
          remoteLink('fresh', true),
        ],
      }),
      getPublicChannelInfo: jest.fn(),
    };
    const attribution = {
      buildInviteAttributionMaps: jest.fn().mockResolvedValue({ maps: true }),
    };
    const inviteSync = {
      persistInviteLinkFromRemote: jest.fn().mockResolvedValue({}),
    };
    const service = new TelegramInviteLinksAutoSyncService(
      prisma as never,
      access as never,
      mtproto as never,
      attribution as never,
      inviteSync as never,
    );
    return { prisma, access, mtproto, attribution, inviteSync, service };
  }
  const insertedUrls = (inviteSync: {
    persistInviteLinkFromRemote: jest.Mock;
  }) =>
    (
      inviteSync.persistInviteLinkFromRemote.mock.calls as [
        { link: { url: string } },
      ][]
    ).map(([params]) => params.link.url);

  it('adds only links the catalog does not have, as Telegram reports them', async () => {
    const { prisma, access, mtproto, attribution, inviteSync, service } = setup(
      [channel('channel-a', cutoff)],
      ['https://t.me/+known', 'https://t.me/joinchat/legacy'],
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: inviteLinkAutoSyncChannelWhere('workspace-1'),
      }),
    );
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledWith(
      expect.objectContaining({ createdFrom: cutoff }),
    );
    expect(insertedUrls(inviteSync)).toEqual(['https://t.me/+fresh']);
    expect(inviteSync.persistInviteLinkFromRemote).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        channelId: 'channel-a',
        link: expect.objectContaining({ requestNeeded: true }) as unknown,
        maps: { maps: true },
      }),
    );
    expect(attribution.buildInviteAttributionMaps).toHaveBeenCalledTimes(1);
    // Stored access records choose the account; no live access check shares
    // a deadline with a publishing transport.
    expect(access.bestMtprotoAccountId).toHaveBeenCalledWith(
      'workspace-1',
      'channel-a',
      TelegramChannelDataType.INVITE_LINKS,
    );
    expect(access.verifiedSyncAccount).not.toHaveBeenCalled();
    expect(mtproto.getPublicChannelInfo).not.toHaveBeenCalled();
    expect(result.details).toEqual({
      channels: 1,
      synced: 1,
      failed: 0,
      imported: 1,
    });
  });

  it('writes nothing and builds no attribution when every link is already known', async () => {
    const { attribution, inviteSync, service } = setup(
      [channel('channel-a')],
      ['https://t.me/+known', 'https://t.me/+legacy', 'https://t.me/+fresh'],
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(inviteSync.persistInviteLinkFromRemote).not.toHaveBeenCalled();
    expect(attribution.buildInviteAttributionMaps).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      'Checked invite links of 1/1 channels; 0 new links.',
    );
  });

  it('continues with the next channel when one channel cannot be read', async () => {
    const { mtproto, inviteSync, service } = setup([
      channel('expired-session'),
      channel('ok'),
    ]);
    mtproto.getAllChannelInviteLinks.mockRejectedValueOnce(
      new Error('AUTH_KEY_UNREGISTERED'),
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(insertedUrls(inviteSync)).toHaveLength(3);
    expect(result.summary).toBe(
      'Checked invite links of 1/2 channels; 3 new links, 1 failed.',
    );
  });

  it('fails the run when no eligible channel could be read', async () => {
    const { access, service } = setup([channel('expired-session')]);
    access.connectedAccount.mockRejectedValueOnce(
      new Error('Telegram user account is not connected'),
    );

    await expect(service.syncWorkspace('workspace-1')).rejects.toThrow(
      'Invite-link discovery failed for all 1 channels.',
    );
  });

  it('makes no Telegram calls when no channel is eligible', async () => {
    const { mtproto, service } = setup([]);

    const result = await service.syncWorkspace('workspace-1');

    expect(mtproto.getAllChannelInviteLinks).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      'Checked invite links of 0/0 channels; 0 new links.',
    );
  });
});
