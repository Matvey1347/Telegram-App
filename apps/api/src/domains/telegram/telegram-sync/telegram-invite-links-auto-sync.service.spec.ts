import { TelegramChannelDataType } from '@prisma/client';
import { TelegramInviteLinksAutoSyncService } from './telegram-invite-links-auto-sync.service';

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

  function setup(channels: ReturnType<typeof channel>[]) {
    const prisma = {
      telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
    };
    const access = {
      verifiedSyncAccount: jest.fn().mockResolvedValue({ id: 'account-1' }),
      mtprotoChannelReference: jest.fn((value: { telegramChatId: string }) => ({
        telegramChatId: value.telegramChatId,
      })),
    };
    const inviteSync = {
      syncChannelInviteLinks: jest
        .fn()
        .mockResolvedValue({ imported: 2, updated: 3, scope: 'ALL_ADMINS' }),
    };
    const service = new TelegramInviteLinksAutoSyncService(
      prisma as never,
      access as never,
      inviteSync as never,
    );
    return { prisma, access, inviteSync, service };
  }

  it('imports the links of every automatically synced channel through the invite-link section only', async () => {
    const { prisma, access, inviteSync, service } = setup([
      channel('private-channel', cutoff),
      channel('public-channel'),
    ]);

    const result = await service.syncWorkspace('workspace-1');

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          isActive: true,
          archivedAt: null,
          autoSyncEnabled: true,
          syncIncludeInviteLinks: true,
          adminLinks: {
            some: {
              telegramUserAccountIntegration: {
                isActive: true,
                status: 'connected',
              },
            },
          },
        }) as unknown,
      }),
    );
    expect(access.verifiedSyncAccount).toHaveBeenCalledWith(
      'workspace-1',
      expect.objectContaining({ id: 'private-channel' }),
      TelegramChannelDataType.INVITE_LINKS,
    );
    expect(inviteSync.syncChannelInviteLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        channelId: 'private-channel',
        account: { id: 'account-1' },
        createdFrom: cutoff,
        lightweight: true,
      }),
    );
    expect(inviteSync.syncChannelInviteLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'public-channel',
        createdFrom: null,
      }),
    );
    expect(result.details).toEqual({
      channels: 2,
      synced: 2,
      partial: 0,
      failed: 0,
      imported: 4,
    });
  });

  it('continues with the next channel when one channel has no verified admin account', async () => {
    const { access, inviteSync, service } = setup([
      channel('lost-access'),
      channel('ok'),
    ]);
    access.verifiedSyncAccount.mockRejectedValueOnce(
      new Error('No connected Telegram account verified for INVITE_LINKS'),
    );
    inviteSync.syncChannelInviteLinks.mockResolvedValueOnce({
      imported: 1,
      updated: 0,
      scope: 'PARTIAL_ADMINS',
    });

    const result = await service.syncWorkspace('workspace-1');

    expect(inviteSync.syncChannelInviteLinks).toHaveBeenCalledTimes(1);
    expect(result.details).toEqual({
      channels: 2,
      synced: 1,
      partial: 1,
      failed: 1,
      imported: 1,
    });
    expect(result.summary).toBe(
      'Synced invite links for 1/2 channels; 1 new links, 1 with partial visibility, 1 failed.',
    );
  });

  it('makes no Telegram calls when no channel is eligible', async () => {
    const { access, inviteSync, service } = setup([]);

    const result = await service.syncWorkspace('workspace-1');

    expect(access.verifiedSyncAccount).not.toHaveBeenCalled();
    expect(inviteSync.syncChannelInviteLinks).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      'Synced invite links for 0/0 channels; 0 new links.',
    );
  });
});
