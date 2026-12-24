import type { AdCampaignTrackingPoint } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

type ObservedPlacement = {
  placementId: string;
  id: string;
  telegramMessageId: string;
  text: string | null;
  formattedText: string | null;
  hasMedia: boolean;
  mediaKind: string | null;
  imageUrls: string[];
  viewsCount: number | null;
  series: AdCampaignTrackingPoint[];
};

export function readCampaignHistory(
  prisma: PrismaService,
  workspaceId: string,
  saleId: string,
) {
  return prisma.$queryRaw<ObservedPlacement[]>`
    WITH tracked AS (
      SELECT a.id, a."publishedAt", a."deletedAt",
        CASE
          WHEN a."managedPostId" IS NULL OR direct."telegramMessageId" = ANY(m."telegramMessageIds") THEN direct.id
          ELSE synced.id
        END AS "postId"
      FROM "TelegramAdSalePlacement" a
      JOIN "TelegramChannel" c ON c.id = a."telegramChannelId" AND c."workspaceId" = a."workspaceId"
      LEFT JOIN "TelegramManagedPost" m ON m.id = a."managedPostId"
        AND m."workspaceId" = a."workspaceId" AND m."telegramChannelId" = c.id
        AND m.status = 'PUBLISHED' AND m."telegramIdVerificationStatus" = 'VERIFIED'
      LEFT JOIN "TelegramPost" direct ON direct.id = a."telegramPostId"
        AND direct."workspaceId" = a."workspaceId" AND direct."telegramChannelId" = c.id
      LEFT JOIN "TelegramPost" synced ON synced."telegramChannelId" = c.id
        AND synced."workspaceId" = a."workspaceId" AND synced."telegramMessageId" = m."telegramMessageIds"[1]
      WHERE a."workspaceId" = ${workspaceId} AND a."telegramAdSaleId" = ${saleId}
        AND a."publishedAt" IS NOT NULL
    )
    SELECT t.id AS "placementId", p.id, p."telegramMessageId", p.text, p."formattedText",
      p."hasMedia", p."mediaKind", p."imageUrls", p."viewsCount",
      COALESCE(history.series, '[]'::jsonb) AS series
    FROM tracked t
    JOIN "TelegramPost" p ON p.id = t."postId"
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('at', to_char(h.at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'views', h.views) ORDER BY h.at) AS series
      FROM (
        SELECT DISTINCT ON (date_trunc('hour', s."collectedAt"))
          s."collectedAt" AS at, s."viewsCount" AS views
        FROM "TelegramPostMetricSnapshot" s
        WHERE s."telegramPostId" = p.id AND s."collectedAt" >= t."publishedAt"
          AND s."collectedAt" <= LEAST(t."publishedAt" + INTERVAL '7 days', t."deletedAt", timezone('UTC', now()))
          AND s."viewsCount" IS NOT NULL
        ORDER BY date_trunc('hour', s."collectedAt"), s."collectedAt" DESC, s.id DESC
      ) h
    ) history ON TRUE`;
}

const hour = 3_600_000;
const day = 24 * hour;

export function campaignTimeline(
  entries: { postKey: string; series: AdCampaignTrackingPoint[] }[],
) {
  const samples = entries
    .flatMap(({ postKey, series }) =>
      series.map(({ at, views }) => ({
        postKey,
        at: Date.parse(at),
        views,
      })),
    )
    .sort((a, b) => a.at - b.at);
  if (!samples.length) return [];
  const step =
    samples[samples.length - 1].at - samples[0].at > 7 * day ? day : hour;
  const lastViews = new Map<string, number>();
  const points = new Map<number, AdCampaignTrackingPoint>();
  let total = 0;
  for (const { postKey, at, views } of samples) {
    total += views - (lastViews.get(postKey) ?? 0);
    lastViews.set(postKey, views);
    points.set(Math.floor(at / step), {
      at: new Date(at).toISOString(),
      views: total,
    });
  }
  return [...points.values()];
}
