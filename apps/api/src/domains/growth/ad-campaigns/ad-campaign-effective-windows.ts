import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { utcDateKey } from '../../telegram/telegram-ad-sales/domain/timezone';
import { campaignInviteWindowMetrics } from './ad-campaign-invite-window-metrics';
import { campaignBotRequestShares } from './bot-request-share';

const startOf = (alias: Prisma.Sql) =>
  Prisma.sql`COALESCE(${alias}."startedAt", ${alias}."placementDate", ${alias}."createdAt")`;

/** The link served an earlier campaign than `c`, so `c` must not be credited with what that one brought. */
function linkReusedSql(linkId: Prisma.Sql) {
  const earlier = Prisma.sql`earlier."workspaceId" = c."workspaceId" AND earlier.id <> c.id
    AND ${startOf(Prisma.sql`earlier`)} < ${startOf(Prisma.sql`c`)}`;
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM "AdCampaign" earlier
      WHERE earlier."telegramInviteLinkId" = ${linkId} AND ${earlier})
    OR EXISTS (SELECT 1 FROM "TelegramInviteLinkSnapshot" seen
      JOIN "AdCampaign" earlier ON earlier.id = seen."adCampaignId"
      WHERE seen."inviteLinkId" = ${linkId} AND seen."adCampaignId" <> c.id AND ${earlier})
    OR EXISTS (SELECT 1 FROM "AdCampaignInviteLinkWindow" held
      JOIN "AdCampaign" earlier ON earlier.id = held."adCampaignId"
      WHERE held."inviteLinkId" = ${linkId} AND held."adCampaignId" <> c.id AND ${earlier})
  )`;
}

/**
 * Whether window `w` of campaign `c` may narrow the campaign's numbers: the
 * user set it (configurationToken), or the link is really shared with an
 * earlier campaign. Any other window is ignored and the campaign counts
 * everything Telegram reports for the link.
 */
export const effectiveWindowSql = Prisma.sql`(
  w."configurationToken" IS NOT NULL OR ${linkReusedSql(Prisma.sql`w."inviteLinkId"`)}
)`;

export async function loadEffectiveWindowIds(prisma: PrismaService, campaignIds: string[]) {
  if (!campaignIds.length) return new Set<string>();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT w.id FROM "AdCampaignInviteLinkWindow" w
    JOIN "AdCampaign" c ON c.id = w."adCampaignId"
    WHERE c.id IN (${Prisma.join(campaignIds)}) AND ${effectiveWindowSql}
  `;
  return new Set(rows.map((row) => row.id));
}

/** What a link must be read with to be counted: its counters, and whether Telegram ever reported them. */
export const COUNTED_LINK_SELECT = {
  id: true, joinedCount: true, requestedCount: true, memberLimit: true, lastSyncedAt: true,
  joinedObserved: true, requestedObserved: true, joinedObservedAt: true, requestedObservedAt: true,
} as const satisfies Prisma.TelegramInviteLinkSelect;
type CountedLink = Prisma.TelegramInviteLinkGetPayload<{ select: typeof COUNTED_LINK_SELECT }>;
type CampaignWithLinks = {
  id: string;
  startedAt: Date | null;
  placementDate: Date | null;
  inviteLinks: CountedLink[];
};
export type CountedCampaign = {
  joinedCount?: number;
  requestedCount?: number;
  /** Requests the system bot brought: they have no link of the campaign, so they are added on top. */
  botRequests?: number;
  /** An effective window cuts the numbers, so link history does not describe them. */
  linksNarrowed?: boolean;
  /** Some counter is not known yet: no cost per subscriber can be shown. */
  countsUnavailable?: boolean;
};

type EffectiveWindow = {
  adCampaignId: string; inviteLinkId: string; fromDate: string | null; currentRequests: boolean;
  timezone: string; joinedCount: number | null; pendingCount: number | null;
};

async function loadEffectiveWindows(prisma: PrismaService, filter: Prisma.Sql): Promise<EffectiveWindow[]> {
  return prisma.$queryRaw<EffectiveWindow[]>`
    SELECT w."adCampaignId", w."inviteLinkId", w."fromDate", w."currentRequests", w.timezone,
      w."joinedCount", w."pendingCount"
    FROM "AdCampaignInviteLinkWindow" w JOIN "AdCampaign" c ON c.id = w."adCampaignId"
    WHERE ${filter} AND ${effectiveWindowSql}
  `;
}

/** Use the same placement/start/creation precedence as the dashboard's campaign period. */
export function loadEffectiveWindowsForPeriod(prisma: PrismaService, workspaceId: string, from: Date, to: Date) {
  return loadEffectiveWindows(prisma, Prisma.sql`c."workspaceId" = ${workspaceId}
    AND COALESCE(c."placementDate", c."startedAt", c."createdAt") BETWEEN ${from} AND ${to}`);
}

/** Load the dashboard's two campaign inputs together, including bots without windows. */
export async function loadDashboardCampaignInputs(prisma: PrismaService, workspaceId: string, from: Date, to: Date) {
  const period = Prisma.sql`c."workspaceId" = ${workspaceId}
    AND COALESCE(c."placementDate", c."startedAt", c."createdAt") BETWEEN ${from} AND ${to}`;
  type InputRow = (EffectiveWindow & { botLinkId: null }) | { botLinkId: string };
  const rows = await prisma.$queryRaw<InputRow[]>`
    SELECT w."adCampaignId", w."inviteLinkId", w."fromDate", w."currentRequests", w.timezone,
      w."joinedCount", w."pendingCount", NULL::text AS "botLinkId"
    FROM "AdCampaignInviteLinkWindow" w JOIN "AdCampaign" c ON c.id = w."adCampaignId"
    WHERE ${period} AND ${effectiveWindowSql}
    UNION ALL
    SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, b."inviteLinkId"
    FROM "AdCampaignBotInviteLink" b JOIN "AdCampaign" c ON c.id = b."adCampaignId"
    WHERE ${period}
  `;
  return {
    windows: rows.filter((row): row is EffectiveWindow & { botLinkId: null } => row.botLinkId == null),
    botLinkIds: [...new Set(rows.flatMap((row) => row.botLinkId == null ? [] : [row.botLinkId]))],
  };
}

/**
 * Campaigns whose link counters are what the campaign list shows: windows,
 * member limits and unknown counters applied, and the stored campaign totals
 * replaced with their sum. Summaries that add up link counters pass their
 * campaigns through here. A campaign without links keeps its stored totals.
 * Requests of the system bot come separately, in `botRequests`.
 */
export async function countCampaignLinks<C extends CampaignWithLinks>(
  prisma: PrismaService,
  workspaceId: string,
  campaigns: C[],
  preloadedWindows?: EffectiveWindow[],
  preloadedBotLinkIds?: string[],
): Promise<Array<C & CountedCampaign>> {
  const linked = campaigns.filter((campaign) => campaign.inviteLinks?.length);
  const ids = [...new Set(linked.map(({ id }) => id))];
  const [windows, botShares] = await Promise.all([
    preloadedWindows ? Promise.resolve(preloadedWindows) : ids.length
      ? loadEffectiveWindows(prisma, Prisma.sql`c.id IN (${Prisma.join(ids)})`)
      : Promise.resolve([]),
    campaignBotRequestShares(prisma, workspaceId, [...new Set(campaigns.map(({ id }) => id))], { linkIds: preloadedBotLinkIds }),
  ]);
  const byLink = new Map(windows.map((window) => [`${window.adCampaignId}:${window.inviteLinkId}`, window]));
  const dateKeys = new Map<string, string>();
  return campaigns.map((campaign) => {
    const botRequests = botShares.get(campaign.id) ?? 0;
    if (!campaign.inviteLinks?.length) return { ...campaign, botRequests };
    const counted = campaign.inviteLinks.map((link) => {
      const window = byLink.get(`${campaign.id}:${link.id}`);
      const start = campaign.startedAt ?? campaign.placementDate;
      let dateKey: string | undefined;
      if (window?.fromDate && window.timezone && start) {
        const key = `${start.getTime()}:${window.timezone}`;
        dateKey = dateKeys.get(key);
        if (dateKey === undefined) {
          dateKey = utcDateKey(start, window.timezone);
          dateKeys.set(key, dateKey);
        }
      }
      const { joined, pending } = campaignInviteWindowMetrics(
        [link], window ? [window] : [], start, dateKey,
      );
      return { link: { ...link, joinedCount: joined ?? 0, requestedCount: pending ?? 0 }, window, known: joined != null && pending != null };
    });
    return {
      ...campaign,
      botRequests,
      inviteLinks: counted.map(({ link }) => link),
      joinedCount: counted.reduce((sum, { link }) => sum + link.joinedCount, 0),
      requestedCount: counted.reduce((sum, { link }) => sum + link.requestedCount, 0),
      linksNarrowed: counted.some(({ window }) => window),
      countsUnavailable: counted.some(({ known }) => !known),
    };
  });
}

/** Which of these campaign links need a default window: only the reused ones. */
export async function loadReusedCampaignLinkIds(prisma: PrismaService, linkIds: string[]) {
  if (!linkIds.length) return new Set<string>();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM "TelegramInviteLink" l
    JOIN "AdCampaign" c ON c.id = l."adCampaignId"
    WHERE l.id IN (${Prisma.join(linkIds)}) AND ${linkReusedSql(Prisma.sql`l.id`)}
  `;
  return new Set(rows.map((row) => row.id));
}

/**
 * Links about to leave their campaign. Keeps a dated record of who had them:
 * without it, a link moved before the next sync looks new to the next campaign,
 * which would count the same people again.
 */
export async function rememberLinkOwners(
  db: Pick<Prisma.TransactionClient, 'telegramInviteLink' | 'telegramInviteLinkSnapshot'>,
  leaving: Prisma.TelegramInviteLinkWhereInput,
) {
  const links = await db.telegramInviteLink.findMany({
    where: { AND: [leaving, { adCampaignId: { not: null } }] },
    select: {
      id: true, workspaceId: true, telegramChannelId: true, adCampaignId: true,
      joinedCount: true, requestedCount: true, joinedObserved: true, requestedObserved: true, isRevoked: true,
    },
  });
  if (!links.length) return;
  const syncedAt = new Date();
  await db.telegramInviteLinkSnapshot.createMany({
    data: links.map((link) => ({
      workspaceId: link.workspaceId, telegramChannelId: link.telegramChannelId,
      inviteLinkId: link.id, adCampaignId: link.adCampaignId, syncedAt, isRevoked: link.isRevoked,
      joinedCount: link.joinedObserved === false ? null : link.joinedCount,
      requestedCount: link.requestedObserved === false ? null : link.requestedCount,
    })),
    skipDuplicates: true,
  });
}
