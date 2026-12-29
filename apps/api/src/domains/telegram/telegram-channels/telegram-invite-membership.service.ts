import { Injectable } from '@nestjs/common';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { PrismaService } from '../../../prisma/prisma.service';
import type { InviteMembershipEvent } from '@api/telegram/shared/invites/telegram-invite-membership-events';

export type InviteLinkMembershipStats = {
  joined: number;
  left: number;
  /** Share of people who joined through the link and later left; null without joins. */
  unsubscribePercent: number | null;
};

/** One key for `https://t.me/+hash` and the legacy `joinchat/hash` form. */
const linkKey = (url: string) => normalizeTelegramInviteLink(url) ?? url;
const urlVariants = (url: string) => {
  const canonical = linkKey(url);
  return [url, canonical, canonical.replace('https://t.me/+', 'https://t.me/joinchat/')];
};
const shortPrefix = (url: string) => url.endsWith('…') ? url.slice(0, -1) : url.endsWith('...') ? url.slice(0, -3) : null;
const hasHashPrefix = (prefix: string) => /^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]+$/.test(prefix);
const prefixVariants = (prefix: string) => [
  prefix,
  prefix.replace('https://t.me/+', 'https://t.me/joinchat/'),
  prefix.replace('https://t.me/joinchat/', 'https://t.me/+'),
];

type OpenMember = {
  id: string | null; // null: created in this batch
  eventId: bigint;
  userId: string;
  closed?: { eventId: bigint; at: Date };
};

/**
 * Ledger of who joined a channel through which invite link and who left, fed by
 * admin-log events. Telegram keeps the log for ~48 hours, so every read has to
 * be recorded here before it is lost. Events are matched by admin-log id (not
 * by second-precision time), so a quick leave and rejoin stays in order, and a
 * replayed batch changes nothing. Cost per batch: at most five queries however
 * many events there are.
 */
@Injectable()
export class TelegramInviteMembershipService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    workspaceId: string,
    channelId: string,
    events: readonly InviteMembershipEvent[],
  ) {
    const counts = { withoutLink: 0, shortened: 0, unknown: 0, saved: 0 };
    if (!events.length) return counts;
    const ordered = [...events].sort((a, b) => {
      const diff = BigInt(a.eventId) - BigInt(b.eventId);
      return diff < 0n ? -1 : diff > 0n ? 1 : 0;
    });
    const joins = ordered.filter(
      (event): event is Extract<InviteMembershipEvent, { kind: 'join' }> =>
        event.kind === 'join',
    );
    const leaves = ordered.filter((event) => event.kind === 'leave');

    const idByUrl = new Map<string, string>();
    const shortMatches = new Map<string, string[]>();
    const known = new Set<string>();
    const unattributed = new Map<string, string>();
    if (joins.length) {
      const prefixes = [...new Set(joins.flatMap(({ link }) => link && shortPrefix(link) && hasHashPrefix(shortPrefix(link)!) ? [shortPrefix(link)!] : []))];
      const links = await this.prisma.telegramInviteLink.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          OR: [
            { url: { in: [...new Set(joins.flatMap(({ link }) => link && !shortPrefix(link) ? urlVariants(link) : []))] } },
            ...prefixes.flatMap((prefix) => prefixVariants(prefix).map((variant) => ({ url: { startsWith: variant } }))),
          ],
        },
        select: { id: true, url: true },
      });
      for (const { id, url } of links) idByUrl.set(linkKey(url), id);
      for (const prefix of prefixes) {
        shortMatches.set(prefix, links.filter(({ url }) => prefixVariants(prefix).some((variant) => url.startsWith(variant))).map(({ id }) => id));
      }
      const stored = await this.prisma.telegramInviteLinkMember.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          joinEventId: { in: joins.map(({ eventId }) => BigInt(eventId)) },
        },
        select: { id: true, joinEventId: true, inviteLinkId: true },
      });
      for (const row of stored) {
        known.add(String(row.joinEventId));
        if (row.inviteLinkId === null) unattributed.set(String(row.joinEventId), row.id);
      }
    }

    // Open memberships per user: stored ones, then joins of this batch.
    const open = new Map<string, OpenMember[]>();
    if (leaves.length) {
      const stored = await this.prisma.telegramInviteLinkMember.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          telegramUserId: { in: [...new Set(leaves.map(({ userId }) => userId))] },
        },
        orderBy: { joinEventId: 'asc' },
        select: { id: true, joinEventId: true, telegramUserId: true, leftEventId: true, leftAt: true },
      });
      for (const row of stored) {
        const list = open.get(row.telegramUserId) ?? [];
        list.push({ id: row.id, eventId: row.joinEventId, userId: row.telegramUserId,
          ...(row.leftAt ? { closed: { eventId: row.leftEventId ?? 0n, at: row.leftAt } } : {}) });
        open.set(row.telegramUserId, list);
      }
    }

    const created: Array<{
      data: {
        workspaceId: string;
        telegramChannelId: string;
        inviteLinkId: string | null;
        joinSource: 'link' | 'request' | 'public';
        telegramUserId: string;
        joinEventId: bigint;
        joinedAt: Date;
        leftEventId?: bigint;
        leftAt?: Date;
      };
      member: OpenMember;
    }> = [];
    const closedStored: OpenMember[] = [];
    const reattributed: Array<{ id: string; linkId: string }> = [];
    for (const event of ordered) {
      const eventId = BigInt(event.eventId);
      if (event.kind === 'join') {
        const prefix = event.link && shortPrefix(event.link);
        const matches = prefix ? shortMatches.get(prefix) : undefined;
        const inviteLinkId = prefix ? (matches?.length === 1 ? matches[0] : null) : event.link ? idByUrl.get(linkKey(event.link)) ?? null : null;
        if (!event.link) counts.withoutLink += 1;
        else if (prefix) counts.shortened += 1;
        if (event.link && !inviteLinkId) counts.unknown += 1;
        if (known.has(event.eventId)) {
          const id = unattributed.get(event.eventId);
          if (id && inviteLinkId && !prefix) reattributed.push({ id, linkId: inviteLinkId });
          continue;
        }
        known.add(event.eventId);
        const member: OpenMember = { id: null, eventId, userId: event.userId };
        created.push({
          member,
          data: {
            workspaceId,
            telegramChannelId: channelId,
            inviteLinkId,
            joinSource: event.source,
            telegramUserId: event.userId,
            joinEventId: eventId,
            joinedAt: event.at,
          },
        });
        const list = open.get(event.userId) ?? [];
        list.push(member);
        open.set(event.userId, list);
      } else {
        // The latest membership still open before this leave. A replayed old
        // leave finds only memberships joined after it and changes nothing.
        const list = open.get(event.userId) ?? [];
        const member = list.reduce<OpenMember | undefined>(
          (latest, candidate) => candidate.eventId < eventId && (!latest || candidate.eventId > latest.eventId) ? candidate : latest,
          undefined,
        );
        if (!member || member.closed) continue;
        member.closed = { eventId, at: event.at };
        if (member.id) closedStored.push(member);
      }
    }

    if (created.length) {
      const result = await this.prisma.telegramInviteLinkMember.createMany({
        data: created.map(({ data, member }) => ({
          ...data,
          ...(member.closed
            ? { leftEventId: member.closed.eventId, leftAt: member.closed.at }
            : {}),
        })),
        skipDuplicates: true,
      });
      counts.saved = result.count;
    }
    if (reattributed.length) {
      await this.prisma.$executeRaw`
        UPDATE "TelegramInviteLinkMember" AS m SET "inviteLinkId" = v.link_id
        FROM unnest(${reattributed.map(({ id }) => id)}::text[],
                    ${reattributed.map(({ linkId }) => linkId)}::text[]) AS v(id, link_id)
        WHERE m."id" = v.id AND m."workspaceId" = ${workspaceId}
          AND m."telegramChannelId" = ${channelId} AND m."inviteLinkId" IS NULL`;
    }
    if (closedStored.length) {
      await this.prisma.$executeRaw`
        UPDATE "TelegramInviteLinkMember" AS m
        SET "leftEventId" = v.left_event_id, "leftAt" = v.left_at
        FROM unnest(${closedStored.map(({ id }) => id)}::text[],
                    ${closedStored.map(({ closed }) => closed!.eventId)}::bigint[],
                    ${closedStored.map(({ closed }) => closed!.at)}::timestamp[])
          AS v(id, left_event_id, left_at)
        WHERE m."id" = v.id AND m."workspaceId" = ${workspaceId}
          AND m."telegramChannelId" = ${channelId} AND m."leftAt" IS NULL`;
    }
    return counts;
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
      if (row.inviteLinkId === null) continue;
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
