import { NotFoundException } from '@nestjs/common';
import { computeRetention } from './ad-campaign-retention';
import { AdCampaignRetentionService } from './ad-campaign-retention.service';

const DAY = 86_400_000;
const now = new Date('2026-12-31T00:00:00Z');
const at = (days: number) => new Date(now.getTime() - days * DAY);

describe('computeRetention', () => {
  it('counts only subscribers old enough for each milestone', () => {
    const result = computeRetention(
      [
        { joinedAt: at(40), leftAt: null }, // stayed
        { joinedAt: at(40), leftAt: new Date(at(40).getTime() + 3 * DAY) }, // left on day 3
        { joinedAt: at(5), leftAt: null }, // too young for 7 and 30
        { joinedAt: at(0.5), leftAt: null }, // too young for all
      ],
      now,
    );
    expect(result).toEqual([
      { days: 1, eligible: 3, retained: 3, rate: 1 },
      { days: 7, eligible: 2, retained: 1, rate: 0.5 },
      { days: 30, eligible: 2, retained: 1, rate: 0.5 },
    ]);
  });

  it('counts leaving exactly at the milestone as retained and returns null rate without eligible', () => {
    const joinedAt = at(10);
    const result = computeRetention([{ joinedAt, leftAt: new Date(joinedAt.getTime() + 7 * DAY) }], now);
    expect(result[1]).toMatchObject({ days: 7, eligible: 1, retained: 1, rate: 1 });
    expect(result[2]).toEqual({ days: 30, eligible: 0, retained: 0, rate: null });
  });
});

describe('AdCampaignRetentionService', () => {
  const make = (campaign: unknown, members: unknown[] = []) => {
    const prisma: any = {
      adCampaign: { findFirst: jest.fn().mockResolvedValue(campaign) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue(members) },
      // Both stored windows of the reused-link case count.
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'w1' }, { id: 'w2' }]),
    };
    return {
      prisma,
      service: new AdCampaignRetentionService(prisma, { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w') } as any),
    };
  };

  it('is workspace scoped and 404s for foreign campaigns', async () => {
    const { prisma, service } = make(null);
    await expect(service.get('u', 'c', now)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.adCampaign.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c', workspaceId: 'w' } }));
  });

  it('reads members only of the campaign links', async () => {
    const { prisma, service } = make({ id: 'c', inviteLinks: [{ id: 'l1' }], inviteLinkWindows: [] }, [{ inviteLinkId: 'l1', joinedAt: at(40), leftAt: null }]);
    const result = await service.get('u', 'c', now);
    expect(prisma.telegramInviteLinkMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'w', inviteLinkId: { in: ['l1'] } } }),
    );
    expect(result.joined).toBe(1);
    expect(result.retention[2]).toMatchObject({ days: 30, retained: 1 });
  });

  it('does not attribute an unlinked member to a campaign', async () => {
    const { service } = make(
      { id: 'c', inviteLinks: [{ id: 'l1' }], inviteLinkWindows: [] },
      [{ inviteLinkId: null, joinedAt: at(40), leftAt: null }],
    );
    expect((await service.get('u', 'c', now)).joined).toBe(0);
  });

  it('counts joins before the campaign date for a link that has no window', async () => {
    const { service } = make(
      { id: 'c', startedAt: at(10), inviteLinks: [{ id: 'l1' }], inviteLinkWindows: [] },
      [{ inviteLinkId: 'l1', joinedAt: at(40), leftAt: null }],
    );
    expect((await service.get('u', 'c', now)).joined).toBe(1);
  });

  it('ignores joins before the campaign start, before the link window and after the end', async () => {
    const campaign = {
      id: 'c',
      startedAt: at(40),
      placementDate: null,
      endedAt: at(20),
      inviteLinks: [{ id: 'l1' }, { id: 'l2' }],
      inviteLinkWindows: [
        { id: 'w1', inviteLinkId: 'l1', fromDate: null, timezone: 'UTC' },
        { id: 'w2', inviteLinkId: 'l2', fromDate: '2026-12-01', timezone: 'UTC' },
      ],
    };
    const member = (inviteLinkId: string, joinedAt: Date) => ({ inviteLinkId, joinedAt, leftAt: null });
    const { service } = make(campaign, [
      member('l1', at(60)), // inherited from the link's previous campaign
      member('l1', at(30)), // inside the window
      member('l1', at(10)), // after the campaign ended
      member('l2', at(35)), // after the campaign start but before l2's fromDate
      member('l2', at(30)), // inside
    ]);
    const result = await service.get('u', 'c', now);
    expect(result.joined).toBe(2);
  });
});
