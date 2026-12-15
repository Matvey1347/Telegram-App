import { TelegramInviteMembershipService } from './telegram-invite-membership.service';

describe('TelegramInviteMembershipService', () => {
  const prisma = {
    telegramInviteLink: { findMany: jest.fn() },
    telegramInviteLinkMember: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      groupBy: jest.fn(),
    },
  };
  let service: TelegramInviteMembershipService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new TelegramInviteMembershipService(prisma as never);
  });

  it('stores joins on known links only and closes the open membership on leave', async () => {
    prisma.telegramInviteLink.findMany.mockResolvedValue([
      { id: 'link-a', url: 'https://t.me/+AAA' },
    ]);
    const joinAt = new Date('2026-12-15T10:00:00Z');
    const leaveAt = new Date('2026-12-15T11:00:00Z');

    await service.record('ws', 'ch', [
      { kind: 'join', userId: '10', at: joinAt, link: 'https://t.me/+AAA' },
      { kind: 'join', userId: '11', at: joinAt, link: 'https://t.me/+UNKNOWN' },
      { kind: 'leave', userId: '10', at: leaveAt },
    ]);

    expect(prisma.telegramInviteLink.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws',
        telegramChannelId: 'ch',
        url: { in: ['https://t.me/+AAA', 'https://t.me/+UNKNOWN'] },
      },
      select: { id: true, url: true },
    });
    expect(prisma.telegramInviteLinkMember.createMany).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'ws',
          telegramChannelId: 'ch',
          inviteLinkId: 'link-a',
          telegramUserId: '10',
          joinedAt: joinAt,
        },
      ],
      skipDuplicates: true,
    });
    expect(prisma.telegramInviteLinkMember.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws',
        telegramChannelId: 'ch',
        telegramUserId: '10',
        leftAt: null,
        joinedAt: { lte: leaveAt },
      },
      data: { leftAt: leaveAt },
    });
  });

  it('does nothing for an empty event list', async () => {
    await service.record('ws', 'ch', []);
    expect(prisma.telegramInviteLink.findMany).not.toHaveBeenCalled();
  });

  it('computes joined, left and the unsubscribe percent per link', async () => {
    prisma.telegramInviteLinkMember.groupBy.mockResolvedValue([
      { inviteLinkId: 'a', leftAt: null, _count: { _all: 3 } },
      { inviteLinkId: 'a', leftAt: new Date(), _count: { _all: 1 } },
    ]);
    const stats = await service.statsForLinks('ws', ['a', 'b']);
    expect(stats.get('a')).toEqual({ joined: 4, left: 1, unsubscribePercent: 25 });
    expect(stats.get('b')).toEqual({ joined: 0, left: 0, unsubscribePercent: null });
  });
});
