import { GrowthInviteLinkReservationService } from './invite-link-reservation.service';

describe('GrowthInviteLinkReservationService', () => {
  it('rejects an Ads acquisition link reserved by mutual promotion under its lock', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'invite-1',
            adCampaignId: null,
            mutualPromotionParticipants: [{ id: 'participant-1' }],
          },
        ]),
      },
    };

    await expect(
      new GrowthInviteLinkReservationService().assertAvailableForAds(
        tx as never,
        'workspace-1',
        ['invite-1'],
        'channel-1',
      ),
    ).rejects.toThrow('reserved by mutual-promotion folders');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });

  function txWith(links: unknown[]) {
    return {
      $executeRaw: jest.fn(),
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue(links) },
    };
  }
  const assign = (tx: unknown, campaignId?: string) =>
    new GrowthInviteLinkReservationService().assertAvailableForAds(
      tx as never, 'workspace-1', ['invite-1'], 'channel-1', campaignId,
    );

  it('accepts a free link of the selected channel', async () => {
    await expect(
      assign(txWith([{ id: 'invite-1', adCampaignId: null, mutualPromotionParticipants: [] }])),
    ).resolves.toBeUndefined();
  });

  it('scopes the lookup to the workspace and channel and rejects foreign links', async () => {
    const tx = txWith([]);
    await expect(assign(tx)).rejects.toThrow('do not belong to selected Telegram channel');
    expect(tx.telegramInviteLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['invite-1'] }, workspaceId: 'workspace-1', telegramChannelId: 'channel-1' },
      }),
    );
  });

  it('explains that a link already used by another campaign cannot be added again', async () => {
    const tx = txWith([{ id: 'invite-1', adCampaignId: 'campaign-1', mutualPromotionParticipants: [] }]);
    await expect(assign(tx, 'campaign-2')).rejects.toThrow('already linked to another campaign');
    await expect(assign(tx, 'campaign-1')).resolves.toBeUndefined();
  });
});
