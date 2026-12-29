import { Prisma } from '@prisma/client';
import type {
  DashboardPartner,
  DashboardPromotion,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  promotionAvatarThumbnails,
  promotionAvatarUrl,
} from '../../growth/promotion-avatar-thumbnails';
import { advertiserPhotoUrl } from '../telegram-crm/telegram-advertiser-photo.service';

/** The client as the board shows it: name, username and the Telegram photo. */
export const partnerSelect = {
  displayName: true,
  telegramUsername: true,
  telegramPhotoUrl: true,
  crmPeers: {
    where: { photoUrl: { not: null } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { photoUrl: true },
  },
} satisfies Prisma.TelegramAdvertiserSelect;

export type PartnerRow = Prisma.TelegramAdvertiserGetPayload<{
  select: typeof partnerSelect;
}>;

type PlanRow = {
  id: string;
  managedPostId: string;
  publicationId: string | null;
  advertiserId: string | null;
  partnerTelegramUsername: string | null;
  arrivals: number | null;
  plannedAt: string | null;
};

const photoOf = (row?: PartnerRow | null) => advertiserPhotoUrl(row);
const username = (value?: string | null) =>
  value?.trim().replace(/^@/, '') || null;

/** Photos are stored inline, so each distinct one is made small once per read. */
export async function partnerPresenter(
  rows: ReadonlyArray<PartnerRow | null | undefined>,
) {
  const thumbnails = await promotionAvatarThumbnails(rows.map(photoOf));
  return (
    row: PartnerRow | null | undefined,
    fallback: string | null,
  ): DashboardPartner | null => {
    const handle = username(row?.telegramUsername) ?? username(fallback);
    const name = row?.displayName?.trim() || handle;
    return name
      ? {
          name,
          username: handle,
          photoUrl: promotionAvatarUrl(thumbnails, photoOf(row)),
        }
      : null;
  };
}

/**
 * Whose VP each managed post belongs to. Posts of one publication share an id, whatever channels
 * they go to. Arrivals are new members and requests since the start, while the VP is measured.
 * `plannedAt` is the channel's time in the plan: a post loses its own once it is out. A post whose
 * publication is no longer in the plan has none, for the channel's other times are of other posts.
 * Only plans older than separate publications keep one time per channel.
 */
export async function readDashboardPromotions(
  db: PrismaService,
  workspaceId: string,
  managedPostIds: string[],
  withPartners = true,
): Promise<Map<string, DashboardPromotion & { plannedAt: Date | null }>> {
  if (!managedPostIds.length) return new Map();
  const plans = await db.$queryRaw<PlanRow[]>`
    SELECT plan.id, placement->>'managedPostId' AS "managedPostId",
      placement->>'publicationId' AS "publicationId",
      plan."advertiserId", plan."partnerTelegramUsername",
      CASE WHEN plan."scheduledAt" <= now() AND COALESCE(plan."trackingEndsAt", now()) >= now() THEN (
        SELECT CASE WHEN bool_and(baseline IS NOT NULL) THEN
          LEAST(2147483647, sum(GREATEST(0, link."joinedCount" - (baseline->>'joinedCount')::numeric
            + COALESCE(link."requestedCount", 0) - COALESCE((baseline->>'requestedCount')::numeric, 0))))::int END
        FROM (SELECT DISTINCT target->>'inviteLinkId' AS id FROM jsonb_array_elements(plan.targets) target) target
        JOIN "TelegramInviteLink" link ON link.id = target.id AND link."workspaceId" = plan."workspaceId"
        LEFT JOIN LATERAL (
          SELECT item AS baseline FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(plan."baselineTargetCounters") = 'array' THEN plan."baselineTargetCounters" ELSE '[]'::jsonb END
          ) item
          WHERE item->>'inviteLinkId' = link.id AND jsonb_typeof(item->'joinedCount') = 'number'
            AND COALESCE(jsonb_typeof(item->'requestedCount'), 'null') IN ('number', 'null') LIMIT 1
        ) opening ON TRUE
      ) END AS arrivals,
      CASE WHEN jsonb_typeof(plan."publicationPost"->'publisherPublications') = 'array'
        AND plan."publicationPost"->'publisherPublications' <> '[]'::jsonb THEN (
        SELECT slot->>'scheduledAt'
        FROM jsonb_array_elements(plan."publicationPost"->'publisherPublications') publication
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(publication->'placements') = 'array'
          THEN publication->'placements' ELSE '[]'::jsonb END) slot
        WHERE publication->>'id' = placement->>'publicationId'
          AND slot->>'telegramChannelId' = placement->>'telegramChannelId' LIMIT 1
      ) ELSE (
        SELECT slot->>'scheduledAt'
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(plan."publicationPost"->'publisherPlacements') = 'array'
          THEN plan."publicationPost"->'publisherPlacements' ELSE '[]'::jsonb END) slot
        WHERE slot->>'telegramChannelId' = placement->>'telegramChannelId' LIMIT 1
      ) END AS "plannedAt"
    FROM "CrossPromotionPlan" plan
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(plan."placementPostIds") = 'array' THEN plan."placementPostIds" ELSE '[]'::jsonb END
    ) placement
    WHERE plan."workspaceId" = ${workspaceId} AND jsonb_typeof(plan.targets) = 'array'
      AND placement->>'managedPostId' IN (${Prisma.join(managedPostIds)})`;
  const ids = withPartners
    ? [...new Set(plans.flatMap((plan) => plan.advertiserId ?? []))]
    : [];
  const partners = ids.length
    ? await db.telegramAdvertiser.findMany({
        where: { workspaceId, id: { in: ids } },
        select: { id: true, ...partnerSelect },
      })
    : [];
  const byId = new Map(partners.map((row) => [row.id, row]));
  const present = await partnerPresenter(partners);
  return new Map(
    plans.map((plan) => [
      plan.managedPostId,
      {
        id: `${plan.id}:${plan.publicationId ?? ''}`,
        partner: present(
          byId.get(plan.advertiserId ?? ''),
          plan.partnerTelegramUsername,
        ),
        arrivals: plan.arrivals,
        plannedAt: plan.plannedAt ? new Date(plan.plannedAt) : null,
      },
    ]),
  );
}

/** The channel's usual views, the same number its card shows. */
export async function readUsualViews(
  db: PrismaService,
  workspaceId: string,
  channelIds: string[],
) {
  if (!channelIds.length) return new Map<string, number>();
  const rows = await db.$queryRaw<
    { telegramChannelId: string; avgViewsAdjusted: number | null }[]
  >`
    SELECT DISTINCT ON ("telegramChannelId") "telegramChannelId", "avgViewsAdjusted"
    FROM "TelegramChannelAudienceSnapshot"
    WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" IN (${Prisma.join(channelIds)})
    ORDER BY "telegramChannelId", "collectedAt" DESC`;
  return new Map(
    rows.flatMap((row) =>
      row.avgViewsAdjusted == null
        ? []
        : [[row.telegramChannelId, Math.round(row.avgViewsAdjusted)] as const],
    ),
  );
}
