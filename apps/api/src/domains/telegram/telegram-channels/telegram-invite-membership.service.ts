import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { InviteMembershipEvent } from '@api/telegram/shared/invites/telegram-invite-membership-events';

export type InviteLinkMembershipStats = {
  joined: number;
  left: number;
  /** Share of people who joined through the link and later left; null without joins. */
  unsubscribePercent: number | null;
};

/**
 * Ledger of who joined a channel through which invite link and who left, fed by
 * admin-log events. Telegram keeps the log for ~48 hours, so every read has to
 * be recorded here before it is lost.
 */
@Injectable()
export class TelegramInviteMembershipService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    workspaceId: string,
    channelId: string,
    events: readonly InviteMembershipEvent[],
  ) {
    if (!events.length) return;
    const joins = events.filter(
      (event): event is Extract<InviteMembershipEvent, { kind: 'join' }> =>
        event.kind === 'join',
    );
    if (joins.length) {
      const links = await this.prisma.telegramInviteLink.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          url: { in: [...new Set(joins.map(({ link }) => link))] },
        },
        select: { id: true, url: true },
      });
      const idByUrl = new Map(links.map(({ id, url }) => [url, id]));
      const data = joins.flatMap((join) => {
        const inviteLinkId = idByUrl.get(join.link);
        return inviteLinkId
          ? [
              {
                workspaceId,
                telegramChannelId: channelId,
                inviteLinkId,
                telegramUserId: join.userId,
                joinedAt: join.at,
              },
            ]
          : [];
      });
      if (data.length) {
        await this.prisma.telegramInviteLinkMember.createMany({
          data,
          skipDuplicates: true,
        });
      }
    }
    for (const event of events) {
      if (event.kind !== 'leave') continue;
      await this.prisma.telegramInviteLinkMember.updateMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          telegramUserId: event.userId,
          leftAt: null,
          joinedAt: { lte: event.at },
        },
        data: { leftAt: event.at },
      });
    }
  }

  async statsForLinks(workspaceId: string, linkIds: readonly string[]) {
    const stats = new Map<string, InviteLinkMembershipStats>(
      linkIds.map((id) => [id, { joined: 0, left: 0, unsubscribePercent: null }]),
    );
    if (!linkIds.length) return stats;
    const rows = await this.prisma.telegramInviteLinkMember.groupBy({
      by: ['inviteLinkId', 'leftAt'],
      where: { workspaceId, inviteLinkId: { in: [...linkIds] } },
      _count: { _all: true },
    });
    for (const row of rows) {
      const entry = stats.get(row.inviteLinkId);
      if (!entry) continue;
      entry.joined += row._count._all;
      if (row.leftAt) entry.left += row._count._all;
    }
    for (const entry of stats.values()) {
      entry.unsubscribePercent = entry.joined
        ? Math.round((entry.left / entry.joined) * 1000) / 10
        : null;
    }
    return stats;
  }
}
