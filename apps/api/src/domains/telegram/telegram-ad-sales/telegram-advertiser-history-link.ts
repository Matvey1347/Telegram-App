import { linksIn, postLink } from './telegram-ad-post-links';
import {
  Prisma,
  type TelegramAdPlacementStatus,
  type TelegramAdSaleStatus,
} from '@prisma/client';

type Placement = {
  status: TelegramAdPlacementStatus;
  scheduledAt: Date;
  publishedAt: Date | null;
  sale: { status: TelegramAdSaleStatus };
};
type Candidate = Omit<Placement, 'sale'> & {
  saleStatus: TelegramAdSaleStatus;
  text: string | null;
  buttonRows: Prisma.JsonValue;
};

function isInvite(key: string | null): key is string {
  return !!key && /^t\.me\/\+[\w-]+$/.test(key);
}

export function historyInvite(text: string | null, buttons: Prisma.JsonValue) {
  const keys = new Set(linksIn(text).filter(isInvite));
  if (Array.isArray(buttons)) {
    for (const row of buttons) {
      if (!Array.isArray(row)) continue;
      for (const button of row) {
        if (
          button &&
          typeof button === 'object' &&
          !Array.isArray(button) &&
          typeof button.url === 'string'
        ) {
          const key = postLink(button.url);
          if (isInvite(key)) keys.add(key);
        }
      }
    }
  }
  return keys.size === 1 ? [...keys][0] : null;
}

/** Supplement the selected links in memory. An explicit placement link always wins. */
export async function addInviteHistory(
  db: Prisma.TransactionClient,
  workspaceId: string,
  links: { url: string; placements: Placement[] }[],
  now: Date,
  verifiedDuplicates: ReadonlySet<string> = new Set(),
) {
  const targets = new Map<string, Placement[][]>();
  for (const link of links) {
    const key = postLink(link.url);
    if (isInvite(key))
      targets.set(key, [...(targets.get(key) ?? []), link.placements]);
  }
  if (!targets.size) return;
  const ambiguous = await db.telegramAdvertiserLink.groupBy({
    by: ['normalizedUrl'],
    _count: { _all: true },
    where: {
      workspaceId,
      normalizedUrl: { in: [...targets.keys()] },
      advertiserChannelId: { not: null },
    },
    having: { normalizedUrl: { _count: { gt: 1 } } },
  });
  for (const item of ambiguous) {
    if (
      !verifiedDuplicates.has(item.normalizedUrl) ||
      targets.get(item.normalizedUrl)?.length !== item._count._all
    )
      targets.delete(item.normalizedUrl);
  }
  if (!targets.size) return;

  // One batch for this client's invites. Only fetch post content for candidate hashes.
  const patterns = [...targets.keys()].map(
    (key) => '%' + key.slice(6).replaceAll('_', '\\_') + '%',
  );
  const rows = await db.$queryRaw<Candidate[]>(Prisma.sql`
    SELECT p.status, p."scheduledAt", p."publishedAt", s.status AS "saleStatus",
           m.text, m."buttonRows"
    FROM "TelegramAdSalePlacement" p
    JOIN "TelegramAdSale" s ON s.id=p."telegramAdSaleId" AND s."workspaceId"=p."workspaceId"
    JOIN "TelegramManagedPost" m ON m.id=p."managedPostId" AND m."workspaceId"=p."workspaceId"
    WHERE p."workspaceId"=${workspaceId} AND p."advertiserLinkId" IS NULL
      AND s.status <> 'CANCELLED'
      AND (p.status IN ('PUBLISHED','COMPLETED') OR
           (p.status='SCHEDULED' AND p."scheduledAt" > ${now}))
      AND (m.text LIKE ANY(${patterns}::text[]) OR m."buttonRows"::text LIKE ANY(${patterns}::text[]))
  `);
  for (const { text, buttonRows, saleStatus, ...placement } of rows) {
    const key = historyInvite(text, buttonRows);
    if (key)
      for (const target of targets.get(key) ?? [])
        target.push({ ...placement, sale: { status: saleStatus } });
  }
}
